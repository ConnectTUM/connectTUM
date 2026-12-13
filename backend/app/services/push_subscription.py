import ipaddress
from urllib.parse import urlsplit
from uuid import UUID, uuid4

from fastapi import HTTPException, status
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.matching_errors import (
    PushSubscriptionNotFoundError,
    body_validation_error,
)
from app.models.matching import PushSubscription
from app.schemas.notification import PushSubscriptionCreate, PushSubscriptionResponse

TRUSTED_PUSH_HOSTS: tuple[str, ...] = (
    "fcm.googleapis.com",
    "updates.push.services.mozilla.com",
    "push.services.mozilla.com",
    "notify.windows.com",
    "push.apple.com",
)


def _host_is_trusted(host: str) -> bool:
    return any(
        host == trusted or host.endswith("." + trusted)
        for trusted in TRUSTED_PUSH_HOSTS
    )


def validate_push_endpoint(endpoint: str) -> str:
    try:
        parts = urlsplit(endpoint)
        port = parts.port
    except ValueError:
        raise body_validation_error("endpoint", "invalid push endpoint") from None
    host = (parts.hostname or "").rstrip(".").lower()
    if (
        parts.scheme != "https"
        or not host
        or parts.username is not None
        or parts.password is not None
        or port not in (None, 443)
        or parts.fragment
        or any(ch.isspace() for ch in endpoint)
    ):
        raise body_validation_error(
            "endpoint", "push endpoint must be a plain HTTPS URL"
        )
    try:
        ipaddress.ip_address(host)
    except ValueError:
        pass
    else:
        raise body_validation_error("endpoint", "IP address endpoints are not allowed")
    if not _host_is_trusted(host):
        raise body_validation_error("endpoint", "untrusted push service")
    return endpoint


async def register_push_subscription(
    session: AsyncSession, user_id: UUID, payload: PushSubscriptionCreate
) -> PushSubscriptionResponse:
    endpoint = validate_push_endpoint(payload.endpoint)
    existing = await session.scalar(
        select(PushSubscription)
        .where(PushSubscription.endpoint == endpoint)
        .with_for_update()
    )
    if existing is not None:
        if existing.user_id != user_id:
            await session.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Subscription belongs to another account",
            )
        existing.p256dh = payload.keys.p256dh
        existing.auth = payload.keys.auth
        subscription = existing
    else:
        subscription = PushSubscription(
            id=uuid4(),
            user_id=user_id,
            endpoint=endpoint,
            p256dh=payload.keys.p256dh,
            auth=payload.keys.auth,
        )
        session.add(subscription)
    await session.commit()
    await session.refresh(subscription)
    return PushSubscriptionResponse(
        id=subscription.id, created_at=subscription.created_at
    )


async def delete_push_subscription(
    session: AsyncSession, user_id: UUID, subscription_id: UUID
) -> None:
    result = await session.execute(
        delete(PushSubscription)
        .where(
            PushSubscription.id == subscription_id, PushSubscription.user_id == user_id
        )
        .execution_options(synchronize_session=False)
    )
    if result.rowcount == 0:
        await session.rollback()
        raise PushSubscriptionNotFoundError
    await session.commit()
