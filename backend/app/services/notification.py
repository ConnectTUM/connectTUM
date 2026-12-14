"""Stage recipient-scoped matching notifications and serve the in-app inbox.

The matching engine and transitions choose recipients in
`backend/app/services/matching/engine.py` and
`backend/app/services/matching/transitions.py`.
Proposal creation stages match_proposed for both participants with the
deadline. Mutual acceptance stages match_completed for both with the result
group ID. The first acceptance produces no notice. Decline stages
match_declined for the partner. Cancellation stages match_cancelled for
participants other than the stop or edit initiator, or for every survivor
when reconciliation finds an incomplete proposal. Expiry stages match_expired
for every participant in the proposal being expired. Those newly suspended
at expiry also receive matching_suspended.

The matching caller commits notifications with the triggering state change.
New in-app rows can stage external delivery work in that transaction.
Sender calls run later through the delivery service.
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
    """Build the unique key from proposal ID, recipient ID and kind code."""
    return f"{proposal_id}:{recipient_id}:{kind.value}"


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
    """Stage an in-app event and any eligible external delivery rows.

    The payload stores the proposal UUID and nullable group UUID as text
    where present. An optional deadline is serialized in ISO format.
    PostgreSQL suppresses conflicts on the proposal, recipient and kind
    key. Only a new row stages delivery work. The caller owns commit and
    rollback for all these writes.

    Args:
        session: Session for the triggering matching transaction.
        recipient_id: User selected by the matching operation.
        kind: Matching event code.
        proposal_id: Proposal that produced the event.
        group_id: Result group from mutual acceptance, when available.
        expires_at: Proposal deadline supplied at creation.
        settings: Controls optional external delivery staging.

    Returns:
        The new notification ID, or None if the deduplication key exists.
    """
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
    """Validate persisted JSON and build the typed in-app response."""
    return NotificationResponse(
        id=notification.id,
        kind=notification.kind,
        payload=NotificationPayload.model_validate(notification.payload),
        created_at=notification.created_at,
        read_at=notification.read_at,
    )


async def list_notifications(
    session: AsyncSession, user_id: UUID, *, limit: int, offset: int
) -> NotificationPage:
    """Read an offset page and the recipient's total unread count.

    Both queries filter by recipient. The page sorts by descending creation
    time and then ascending ID for ties. Offset paging can shift as new
    rows arrive. The count is a separate query, so concurrent writes can
    make it reflect a different snapshot from the page. The caller manages
    the session and no writes are committed here.

    Args:
        session: Session used for both reads.
        user_id: Recipient whose inbox is visible to the caller.
        limit: Maximum number of items on this page.
        offset: Number of ordered items to skip.

    Returns:
        The page and the count of all recipient rows with null read_at.
    """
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
    """Acknowledge a notification and commit the first read timestamp.

    The write requires both the recipient and notification IDs and a null
    read_at. A repeat acknowledgement reads back the earlier timestamp.
    The recipient-scoped lookup refreshes any loaded instance before the
    service commits and builds the response.

    Args:
        session: Session whose transaction this operation commits or rolls back.
        user_id: Recipient authorized to acknowledge the notification.
        notification_id: Inbox item to acknowledge.
        now: Timestamp override. Defaults to the current UTC time.

    Returns:
        The recipient's acknowledged notification.

    Raises:
        NotificationNotFoundError: After rollback if the ID is absent or
            belongs to another recipient.
    """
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
