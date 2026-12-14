"""Store browser push destinations and key material for authenticated users.

The optional subscription API manages ownership and registration. The
delivery service consults stored subscriptions when staging and claiming
push deliveries, and a registered sender performs external I/O.
"""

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
    """Match an allowed host or a subdomain on a DNS label boundary."""
    return any(
        host == trusted or host.endswith("." + trusted)
        for trusted in TRUSTED_PUSH_HOSTS
    )


def validate_push_endpoint(endpoint: str) -> str:
    """Apply the push endpoint URL and host policy before storage.

    Require HTTPS, a host, and either the default port or explicit port 443.
    Reject credentials, nonempty fragments, whitespace and IP literals. For
    the allowlist check, lowercase the parsed host and strip trailing dots.
    The check uses URL text only. Paths and queries pass through verbatim.

    Args:
        endpoint: Endpoint string from the subscription request.

    Returns:
        The original endpoint string used for storage and uniqueness.

    Raises:
        RequestValidationError: HTTP 422 for the endpoint field if parsing or
            a policy check fails.
    """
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
    """Create a subscription or replace its keys for the existing owner.

    Endpoint uniqueness applies across accounts to the exact stored string.
    Lock an existing matching row to serialize updates. Key rotation
    preserves the row ID and creation time. The request schema validates
    p256dh and auth as length-bounded text. This service stores both strings
    verbatim without decoding or cryptographic checks.
    For a missing row, concurrent inserts rely on the database's unique
    constraint. A losing insert can raise an integrity error, which reaches
    the request session for rollback and the global database error handler.

    Args:
        session: Request session used to commit changes and refresh the row.
        user_id: Authenticated user who will own or update the subscription.
        payload: Endpoint and length-validated browser keys.

    Returns:
        The subscription ID and original creation timestamp.

    Raises:
        RequestValidationError: If endpoint validation fails.
        HTTPException: HTTP 409 after rollback when another user owns the
            existing endpoint.
        IntegrityError: If a concurrent insert violates endpoint uniqueness.
    """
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
    """Delete an owned subscription and commit its cascading delivery deletions.

    The database also removes terminal delivery history for the subscription.
    A worker that already copied the endpoint and keys can still attempt a
    send from that claim.

    Args:
        session: Request session whose transaction this operation finishes.
        user_id: Authenticated owner required by the delete predicate.
        subscription_id: Subscription selected for removal.

    Raises:
        PushSubscriptionNotFoundError: HTTP 404 after rollback if the ID is
            absent or belongs to someone else.
    """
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
