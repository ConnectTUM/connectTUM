
from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from datetime import datetime, timedelta
from enum import StrEnum
from typing import Protocol
from uuid import UUID, uuid4

from sqlalchemy import delete, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.matching_config import MatchingSettings, matching_settings
from app.enums.notification import DeliveryChannel, DeliveryStatus
from app.models.matching import Notification, NotificationDelivery, PushSubscription
from app.services.matching.transactions import utc_now

logger = logging.getLogger(__name__)

MAX_ERROR_LENGTH = 200



class DeliveryOutcome(StrEnum):
    DELIVERED = "delivered"
    RETRY = "retry"
    GONE = "gone"  
    PERMANENT_FAILURE = "permanent_failure"


@dataclass(frozen=True, slots=True)
class DeliveryMessage:

    notification_id: UUID
    kind: str
    proposal_id: str | None
    group_id: str | None
    idempotency_key: str


@dataclass(frozen=True, slots=True)
class DeliveryDestination:
    channel: DeliveryChannel
    recipient_id: UUID
    destination_key: str
    push_endpoint: str | None = None
    push_p256dh: str | None = None
    push_auth: str | None = None


@dataclass(frozen=True, slots=True)
class DeliveryResult:
    outcome: DeliveryOutcome
    error: str | None = None


class DeliverySender(Protocol):
    async def send(
        self, destination: DeliveryDestination, message: DeliveryMessage
    ) -> DeliveryResult: ...


_SENDERS: dict[DeliveryChannel, DeliverySender] = {}


def register_sender(channel: DeliveryChannel, sender: DeliverySender) -> None:
    _SENDERS[channel] = sender


def unregister_sender(channel: DeliveryChannel) -> None:
    _SENDERS.pop(channel, None)


def configured_channels() -> frozenset[DeliveryChannel]:
    return frozenset(_SENDERS)


def sanitize_error(error: str | None) -> str | None:
    if error is None:
        return None
    cleaned = "".join(ch for ch in error if ch.isprintable())
    return cleaned[:MAX_ERROR_LENGTH]


def backoff(attempts: int, settings: MatchingSettings) -> timedelta:
    seconds = settings.delivery_base_backoff_seconds * (2 ** max(attempts - 1, 0))
    return timedelta(seconds=min(seconds, settings.delivery_max_backoff_seconds))



async def stage_deliveries(
    session: AsyncSession,
    notification_id: UUID,
    recipient_id: UUID,
    *,
    settings: MatchingSettings = matching_settings,
) -> None:
    if not settings.external_delivery_enabled:
        return
    channels = configured_channels()
    rows: list[dict] = []
    if DeliveryChannel.PUSH in channels:
        subscriptions = await session.scalars(
            select(PushSubscription.id).where(PushSubscription.user_id == recipient_id)
        )
        rows.extend(
            {
                "id": uuid4(),
                "notification_id": notification_id,
                "channel": DeliveryChannel.PUSH.value,
                "destination_key": str(subscription_id),
                "subscription_id": subscription_id,
                "status": DeliveryStatus.PENDING.value,
            }
            for subscription_id in subscriptions
        )
    if DeliveryChannel.EMAIL in channels:
        rows.append(
            {
                "id": uuid4(),
                "notification_id": notification_id,
                "channel": DeliveryChannel.EMAIL.value,
                "destination_key": str(recipient_id),
                "subscription_id": None,
                "status": DeliveryStatus.PENDING.value,
            }
        )
    if rows:
        await session.execute(
            pg_insert(NotificationDelivery)
            .values(rows)
            .on_conflict_do_nothing(constraint="uq_notification_delivery")
        )


@dataclass(frozen=True, slots=True)
class _Claim:
    delivery_id: UUID
    attempts: int
    destination: DeliveryDestination
    message: DeliveryMessage


async def _claim_batch(
    session: AsyncSession, now: datetime, settings: MatchingSettings
) -> list[_Claim]:
    channels = [channel.value for channel in configured_channels()]
    deliveries = list(
        await session.scalars(
            select(NotificationDelivery)
            .where(
                NotificationDelivery.status.in_(
                    (DeliveryStatus.PENDING.value, DeliveryStatus.SENDING.value)
                ),
                NotificationDelivery.next_attempt_at <= now,
                NotificationDelivery.channel.in_(channels),
            )
            .order_by(NotificationDelivery.next_attempt_at, NotificationDelivery.id)
            .limit(settings.batch_size)
            .with_for_update(skip_locked=True)
            .execution_options(populate_existing=True)
        )
    )
    claims: list[_Claim] = []
    lease_until = now + timedelta(seconds=settings.delivery_lease_seconds)
    for delivery in deliveries:
        if delivery.attempts >= settings.delivery_max_attempts:
            delivery.status = DeliveryStatus.FAILED.value
            delivery.last_error = delivery.last_error or "max attempts reached"
            continue
        notification = await session.get(Notification, delivery.notification_id)
        destination = await _destination(session, delivery, notification)
        if notification is None or destination is None:
            delivery.status = DeliveryStatus.FAILED.value
            delivery.last_error = "destination unavailable"
            continue
        delivery.status = DeliveryStatus.SENDING.value
        delivery.attempts += 1
        delivery.next_attempt_at = lease_until
        payload = notification.payload or {}
        claims.append(
            _Claim(
                delivery_id=delivery.id,
                attempts=delivery.attempts,
                destination=destination,
                message=DeliveryMessage(
                    notification_id=notification.id,
                    kind=notification.kind,
                    proposal_id=payload.get("proposal_id"),
                    group_id=payload.get("group_id"),
                    idempotency_key=f"{delivery.id}",
                ),
            )
        )
    await session.commit()
    return claims


async def _destination(
    session: AsyncSession,
    delivery: NotificationDelivery,
    notification: Notification | None,
) -> DeliveryDestination | None:
    if notification is None:
        return None
    channel = DeliveryChannel(delivery.channel)
    if channel is DeliveryChannel.PUSH:
        if delivery.subscription_id is None:
            return None
        subscription = await session.get(PushSubscription, delivery.subscription_id)
        if subscription is None or subscription.user_id != notification.user_id:
            return None
        return DeliveryDestination(
            channel=channel,
            recipient_id=notification.user_id,
            destination_key=delivery.destination_key,
            push_endpoint=subscription.endpoint,
            push_p256dh=subscription.p256dh,
            push_auth=subscription.auth,
        )
    return DeliveryDestination(
        channel=channel,
        recipient_id=notification.user_id,
        destination_key=delivery.destination_key,
    )


async def _record_result(
    session: AsyncSession,
    claim: _Claim,
    result: DeliveryResult,
    now: datetime,
    settings: MatchingSettings,
) -> None:
    still_ours = (
        NotificationDelivery.id == claim.delivery_id,
        NotificationDelivery.status == DeliveryStatus.SENDING.value,
        NotificationDelivery.attempts == claim.attempts,
    )
    error = sanitize_error(result.error)
    if result.outcome is DeliveryOutcome.DELIVERED:
        values = {
            "status": DeliveryStatus.DELIVERED.value,
            "delivered_at": now,
            "last_error": None,
        }
    elif result.outcome is DeliveryOutcome.RETRY and (
        claim.attempts < settings.delivery_max_attempts
    ):
        values = {
            "status": DeliveryStatus.PENDING.value,
            "next_attempt_at": now + backoff(claim.attempts, settings),
            "last_error": error,
        }
    else:
        values = {"status": DeliveryStatus.FAILED.value, "last_error": error}

    updated = await session.execute(
        update(NotificationDelivery)
        .where(*still_ours)
        .values(**values)
        .execution_options(synchronize_session=False)
    )
    if (
        updated.rowcount
        and result.outcome is DeliveryOutcome.GONE
        and claim.destination.channel is DeliveryChannel.PUSH
    ):
        await session.execute(
            delete(PushSubscription)
            .where(PushSubscription.id == UUID(claim.destination.destination_key))
            .execution_options(synchronize_session=False)
        )
    await session.commit()


async def process_due_deliveries(
    session_factory: async_sessionmaker[AsyncSession],
    *,
    settings: MatchingSettings = matching_settings,
    now_fn=utc_now,
) -> int:
    if not settings.external_delivery_enabled or not _SENDERS:
        return 0
    async with session_factory() as session:
        claims = await _claim_batch(session, now_fn(), settings)
    for claim in claims:
        sender = _SENDERS.get(claim.destination.channel)
        if sender is None:
            result = DeliveryResult(DeliveryOutcome.RETRY, "sender unavailable")
        else:
            try:
                result = await asyncio.wait_for(
                    sender.send(claim.destination, claim.message),
                    timeout=settings.delivery_timeout_seconds,
                )
            except TimeoutError:
                result = DeliveryResult(DeliveryOutcome.RETRY, "timeout")
            except Exception as exc:  # noqa: BLE001 - never leak provider details
                result = DeliveryResult(DeliveryOutcome.RETRY, type(exc).__name__)
        async with session_factory() as session:
            await _record_result(session, claim, result, now_fn(), settings)
    return len(claims)
