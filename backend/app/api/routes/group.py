from uuid import UUID
from typing import Annotated


from fastapi import APIRouter, HTTPException, status, Depends, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.onboarding import require_complete_profile
from app.db.session import get_db
from app.models.user import User
from app.schemas.group import (
    GroupBrowse,
    GroupCreate,
    GroupResponse,
    LanguageGroupCreate,
    StudyGroupSearch,
)
from app.schemas.group_member import GroupMemberResponse
from app.services import group as group_service

router = APIRouter(
    prefix="/groups",
    tags=["Groups"],
)

CurrentUser = Annotated[User, Depends(require_complete_profile)]
DbSession = Annotated[AsyncSession, Depends(get_db)]


@router.get(
    "",
    response_model=list[GroupResponse],
)
async def get_groups(
    params: Annotated[GroupBrowse, Query()],
    current_user: CurrentUser,
    session: DbSession,
) -> list[GroupResponse]:
    return await group_service.browse_groups(session, current_user.id, params)


@router.post(
    "",
    response_model=GroupResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_group(
    group: GroupCreate, current_user: CurrentUser, session: DbSession
) -> GroupResponse:
    if isinstance(group, LanguageGroupCreate):
        raise HTTPException(status_code=501)
    return await group_service.create_study_group(session, current_user.id, group)


@router.get(
    "/search",
    response_model=list[GroupResponse],
)
async def search_groups(
    params: Annotated[StudyGroupSearch, Query()],
    current_user: CurrentUser,
    session: DbSession,
) -> list[GroupResponse]:
    return await group_service.search_study_groups(session, current_user.id, params)


@router.get(
    "/me",
    response_model=list[GroupResponse],
)
async def get_my_groups(
    current_user: CurrentUser, session: DbSession
) -> list[GroupResponse]:
    return await group_service.get_my_groups(session, current_user.id)


@router.get(
    "/{group_id}",
    response_model=GroupResponse,
)
async def get_group(group_id: UUID, current_user: CurrentUser, session: DbSession):
    return await group_service.get_group(session, group_id, current_user.id)


@router.get(
    "/{group_id}/members",
    response_model=list[GroupMemberResponse],
)
async def get_group_members(
    group_id: UUID, current_user: CurrentUser, session: DbSession
):
    return await group_service.get_group_members(session, group_id)


@router.post(
    "/{group_id}/members",
    response_model=GroupMemberResponse,
    status_code=status.HTTP_201_CREATED,
)
async def join_group(group_id: UUID, current_user: CurrentUser, session: DbSession):
    return await group_service.join_group(session, current_user.id, group_id)


@router.delete(
    "/{group_id}/members/me",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def leave_group(
    group_id: UUID, current_user: CurrentUser, session: DbSession
) -> Response:
    await group_service.leave_group(session, current_user.id, group_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
