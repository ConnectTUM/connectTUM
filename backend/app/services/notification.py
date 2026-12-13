"""
Notifications written in same transactio as the lifecycle eventthat causes them, so they exist IF the event committed.
The de-duplication key <proposal UUID>:<recipient UUID>:<kind>  with INSERT ... ON CONFLICT DO NOTHING so doesnt abort ransaction.

Payloads only contain proposal_id, group_i and (for proposals),expires_at.
"""

from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import func, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.matching_config import MatchingSettings, matching_settings
from app.core.matching_errors import NotificationNotFoundError
from app.enums.notification import NotificationKind
from app.models.matching import Notification
from app.schemas.notification import (
    NotificationPage,
    NotificationPayload,
    NotificationResponse,
)
from app.services import notification_delivery
from app.services.matching.transactions import utc_now


def deduplication_key(
    proposal_id: UUID, recipient_id: UUID, kind: NotificationKind
) -> str:
    return f"{proposal_id}:{recipient_id}:{kind.value}"


"""Insert a notification in the caller's transaction (no commit)
    Returns  new id, or None if identical notification already exists.
"""


async def stage_notification(
    session: AsyncSession,
    *,
    recipient_id: UUID,
    kind: NotificationKind,
    proposal_id: UUID,
    group_id: UUID | None = None,
    expires_at: datetime | None = None,
    settings: MatchingSettings = matching_settings,
) -> UUID | None:

    payload: dict[str, str | None] = {
        "proposal_id": str(proposal_id),
        "group_id": str(group_id) if group_id is not None else None,
    }
    if expires_at is not None:
        payload["expires_at"] = expires_at.isoformat()

    notification_id = await session.scalar(
        pg_insert(Notification)
        .values(
            id=uuid4(),
            user_id=recipient_id,
            kind=kind.value,
            payload=payload,
            deduplication_key=deduplication_key(proposal_id, recipient_id, kind),
        )
        .on_conflict_do_nothing(index_elements=[Notification.deduplication_key])
        .returning(Notification.id)
    )
    if notification_id is not None:
        await notification_delivery.stage_deliveries(
            session, notification_id, recipient_id, settings=settings
        )
    return notification_id


def to_response(notification: Notification) -> NotificationResponse:
    return NotificationResponse(
        id=notification.id,
        kind=notification.kind,
        payload=NotificationPayload.model_validate(notification.payload),
        created_at=notification.created_at,
        read_at=notification.read_at,
    )


"""Recipient's notifications

    unread_count counts all unread notifications of the recipient, not only on current page.
    """


async def list_notifications(
    session: AsyncSession, user_id: UUID, *, limit: int, offset: int
) -> NotificationPage:

    rows = await session.scalars(
        select(Notification)
        .where(Notification.user_id == user_id)
        .order_by(Notification.created_at.desc(), Notification.id.asc())
        .limit(limit)
        .offset(offset)
    )
    unread = await session.scalar(
        select(func.count())
        .select_from(Notification)
        .where(Notification.user_id == user_id, Notification.read_at.is_(None))
    )
    return NotificationPage(
        items=[to_response(row) for row in rows], unread_count=unread or 0
    )


async def mark_notification_read(
    session: AsyncSession,
    user_id: UUID,
    notification_id: UUID,
    *,
    now: datetime | None = None,
) -> NotificationResponse:
    await session.execute(
        update(Notification)
        .where(
            Notification.id == notification_id,
            Notification.user_id == user_id,
            Notification.read_at.is_(None),
        )
        .values(read_at=now or utc_now())
        .execution_options(synchronize_session=False)
    )
    notification = await session.scalar(
        select(Notification)
        .where(Notification.id == notification_id, Notification.user_id == user_id)
        .execution_options(populate_existing=True)
    )
    if notification is None:
        await session.rollback()
        raise NotificationNotFoundError
    await session.commit()
    return to_response(notification)
