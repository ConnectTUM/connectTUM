"""Stage external notification deliveries and process leased work.

Staging shares the notification producer's transaction. When enabled by the
application lifespan, the matching worker calls the processor as the final
phase of each cycle. Staging and processing both require
MATCHING_EXTERNAL_DELIVERY_ENABLED and a process-local sender for the channel.
MATCHING_PUSH_SUBSCRIPTIONS_ENABLED controls route inclusion independently.
The application starts with an empty registry and supplies no concrete email
or push sender.
"""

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
    """Classify a sender result for success, retry, or terminal failure."""

    DELIVERED = "delivered"
    RETRY = "retry"
    GONE = "gone"
    PERMANENT_FAILURE = "permanent_failure"


@dataclass(frozen=True, slots=True)
class DeliveryMessage:
    """Carry matching identifiers and a delivery ID stable across attempts."""

    notification_id: UUID
    kind: str
    proposal_id: str | None
    group_id: str | None
    idempotency_key: str


@dataclass(frozen=True, slots=True)
class DeliveryDestination:
    """Carry a recipient reference for email or endpoint and keys for push."""

    channel: DeliveryChannel
    recipient_id: UUID
    destination_key: str
    push_endpoint: str | None = None
    push_p256dh: str | None = None
    push_auth: str | None = None


@dataclass(frozen=True, slots=True)
class DeliveryResult:
    """Report the sender outcome and an optional diagnostic for persistence."""

    outcome: DeliveryOutcome
    error: str | None = None


class DeliverySender(Protocol):
    """Define the async transport adapter registered for a delivery channel."""

    # Attempt one send and pass its outcome to the processor.
    async def send(
        self, destination: DeliveryDestination, message: DeliveryMessage
    ) -> DeliveryResult: ...


_SENDERS: dict[DeliveryChannel, DeliverySender] = {}


def register_sender(channel: DeliveryChannel, sender: DeliverySender) -> None:
    """Install or replace one channel's sender in the current process."""
    _SENDERS[channel] = sender


def unregister_sender(channel: DeliveryChannel) -> None:
    """Remove a sender from the process registry and leave queued rows in place."""
    _SENDERS.pop(channel, None)


def configured_channels() -> frozenset[DeliveryChannel]:
    """Snapshot the channels with local senders for staging or claiming."""
    return frozenset(_SENDERS)


def sanitize_error(error: str | None) -> str | None:
    """Keep up to 200 printable characters from a diagnostic, if supplied."""
    if error is None:
        return None
    cleaned = "".join(ch for ch in error if ch.isprintable())
    return cleaned[:MAX_ERROR_LENGTH]


def backoff(attempts: int, settings: MatchingSettings) -> timedelta:
    """Use the base delay on the first claim, then double it up to the cap."""
    seconds = settings.delivery_base_backoff_seconds * (2 ** max(attempts - 1, 0))
    return timedelta(seconds=min(seconds, settings.delivery_max_backoff_seconds))


async def stage_deliveries(
    session: AsyncSession,
    notification_id: UUID,
    recipient_id: UUID,
    *,
    settings: MatchingSettings = matching_settings,
) -> None:
    """Queue deliveries for the new notification in the caller's transaction.

    Push uses each current subscription owned by the recipient, keyed by
    subscription ID. Email uses one destination keyed by recipient ID. New
    rows are pending and due at the database's current transaction time.
    The unique notification, channel and destination tuple suppresses repeats.
    The caller commits the staged rows with the in-app notification.

    Args:
        session: Session staging the new notification.
        notification_id: In-app record that owns each delivery.
        recipient_id: User whose subscriptions or email sender reference apply.
        settings: Controls whether external deliveries are staged.
    """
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
    """Snapshot sender inputs and the attempt number used to guard its result."""

    delivery_id: UUID
    attempts: int
    destination: DeliveryDestination
    message: DeliveryMessage


async def _claim_batch(
    session: AsyncSession, now: datetime, settings: MatchingSettings
) -> list[_Claim]:
    """Lock a bounded batch of due rows and commit new claims before I/O.

    next_attempt_at is the scheduled time for pending rows and the lease
    deadline for sending rows. Both become eligible when that time is reached
    and their channels have local senders. Select up to batch_size by
    next_attempt_at then ID. FOR UPDATE SKIP LOCKED lets other processors
    claim different rows while these row locks are held.
    Exhausted rows and unavailable destinations consume selection slots and
    are marked failed in the same commit.

    Args:
        session: Session for selecting, updating and committing the batch.
        now: Time sample for due checks and the shared lease deadline.
        settings: Batch limit, claim attempt budget and lease duration.

    Returns:
        Committed claims with one attempt consumed for each sender call
        scheduled, even if sending is later interrupted or skipped.
    """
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
    # All rows claimed here become eligible for recovery at the same time.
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
    """Resolve sender inputs at claim time.

    A push subscription must still exist and belong to the notification's
    recipient. Use the keys stored at lookup time. Email supplies the
    recipient ID for the sender to resolve. A missing notification or
    unusable push subscription leaves no destination.
    """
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
    """Commit one sender outcome if the row still has this claim's attempt.

    The update requires matching ID, sending status and attempt number.
    A reclaim invalidates the old attempt. An expired lease alone still
    allows the old result to be recorded if the row has yet to be reclaimed.
    Delivered rows receive a timestamp and clear the last error. Retryable
    outcomes below the attempt limit become pending with capped backoff from
    now. Exhausted retries, permanent failures and gone destinations become
    failed. A matched gone-push result also deletes the subscription by ID
    in this transaction, even if its keys changed after the claim. Deletion
    cascades to all deliveries referencing that subscription.
    """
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
    """Process one claimed batch sequentially with a session per result.

    Close the claim session before external I/O. Look up the sender for
    each claim and await it with the configured timeout. A missing sender,
    a timeout or an ordinary sender exception becomes a retryable result.
    For other sender exceptions, the retry diagnostic is the class name.

    Every claim shares one lease deadline. It can pass while earlier sends
    are running, and this loop can still send a later claim after another
    processor has reclaimed it. Outcome guards limit stale writes. Duplicate
    external sends remain possible, including after a send succeeds and its
    result commit fails. The delivery ID is available to senders as an
    idempotency key.

    Cancellation or a database failure can abort the batch. Session cleanup
    ends open transactions. Committed sending rows without recorded outcomes
    are eligible again at lease expiry if their channel is configured, and
    the next claim enforces the attempt limit.

    Args:
        session_factory: Opens the claim session and a fresh session per result.
        settings: Controls delivery enablement, leases, timeouts and retries.
        now_fn: Supplies time for the batch claim and each result update.

    Returns:
        The number of claims processed on normal completion, reported as
        "delivered" by the matching worker. This includes failed, retryable
        and stale outcomes. Returns zero when disabled or no senders are
        available.
    """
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
