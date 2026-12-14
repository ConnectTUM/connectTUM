from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.onboarding import require_complete_profile
from app.db.session import get_db
from app.models.user import User
from app.schemas.notification import (
    NotificationPage,
    NotificationReadUpdate,
    NotificationResponse,
    PageParams,
)
from app.services import notification as notification_service

# These routes expose persisted in-app notifications under /api/v1.
router = APIRouter(prefix="/notifications", tags=["Notifications"])

# Authentication and profile enforcement precede recipient scoping. The
# administrator exemption from profile completion still uses the caller's ID.
CurrentUser = Annotated[User, Depends(require_complete_profile)]
DbSession = Annotated[AsyncSession, Depends(get_db)]


# PageParams validates limit and offset. The service counts unread items
# across the caller's full inbox, including items outside this page.
@router.get("", response_model=NotificationPage)
async def list_notifications(
    params: Annotated[PageParams, Query()],
    current_user: CurrentUser,
    session: DbSession,
) -> NotificationPage:
    user_id = current_user.id
    return await notification_service.list_notifications(
        session, user_id, limit=params.limit, offset=params.offset
    )


# The body validates a read acknowledgement with read=true. The service
# preserves the first read timestamp and returns 404 for absent or foreign IDs.
@router.patch("/{notification_id}", response_model=NotificationResponse)
async def mark_notification_read(
    notification_id: UUID,
    body: NotificationReadUpdate,
    current_user: CurrentUser,
    session: DbSession,
) -> NotificationResponse:
    user_id = current_user.id
    return await notification_service.mark_notification_read(
        session, user_id, notification_id
    )
