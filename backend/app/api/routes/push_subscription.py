from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.onboarding import require_complete_profile
from app.db.session import get_db
from app.models.user import User
from app.schemas.notification import PushSubscriptionCreate, PushSubscriptionResponse
from app.services import push_subscription as push_service

# backend/app/api/router.py includes this router at assembly time when
# MATCHING_PUSH_SUBSCRIPTIONS_ENABLED is true. It exposes destination storage.
router = APIRouter(prefix="/notifications/push-subscriptions", tags=["Notifications"])

# Both mutations use the authenticated caller's ID, including administrators
# who bypass profile completion.
CurrentUser = Annotated[User, Depends(require_complete_profile)]
DbSession = Annotated[AsyncSession, Depends(get_db)]


# Both creation and same-owner key updates return 201 with the subscription
# ID and creation time. The service reports endpoint ownership conflicts as 409.
@router.post(
    "", response_model=PushSubscriptionResponse, status_code=status.HTTP_201_CREATED
)
async def register_push_subscription(
    payload: PushSubscriptionCreate, current_user: CurrentUser, session: DbSession
) -> PushSubscriptionResponse:
    user_id = current_user.id
    return await push_service.register_push_subscription(session, user_id, payload)


# Delete by subscription ID and owner. Absent and foreign IDs both yield 404.
@router.delete("/{subscription_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_push_subscription(
    subscription_id: UUID, current_user: CurrentUser, session: DbSession
) -> Response:
    user_id = current_user.id
    await push_service.delete_push_subscription(session, user_id, subscription_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
