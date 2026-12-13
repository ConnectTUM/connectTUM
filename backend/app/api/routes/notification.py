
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

router = APIRouter(prefix="/notifications", tags=["Notifications"])

CurrentUser = Annotated[User, Depends(require_complete_profile)]
DbSession = Annotated[AsyncSession, Depends(get_db)]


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
