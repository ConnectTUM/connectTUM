

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.onboarding import require_complete_profile
from app.db.session import get_db
from app.models.user import User
from app.schemas.group import GroupResponse
from app.schemas.notification import PageParams
from app.services import my_groups as my_groups_service

router = APIRouter(prefix="/groups", tags=["Groups"])

CurrentUser = Annotated[User, Depends(require_complete_profile)]
DbSession = Annotated[AsyncSession, Depends(get_db)]


@router.get("/me", response_model=list[GroupResponse])
async def list_my_groups(
    params: Annotated[PageParams, Query()],
    current_user: CurrentUser,
    session: DbSession,
) -> list[GroupResponse]:
    user_id = current_user.id
    return await my_groups_service.list_my_groups(
        session, user_id, limit=params.limit, offset=params.offset
    )
