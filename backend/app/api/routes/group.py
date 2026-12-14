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

# Routes under /api/v1/groups require bearer authentication and local account
# status checks. Missing or invalid credentials yield 401 with a Bearer
# challenge. An absent or incomplete profile returns the structured 403
# PROFILE_COMPLETION_REQUIRED for a non-admin. Administrators bypass profile
# completion after authentication. Membership operations use the resolved
# local account ID. Lookup and membership conflicts use a string detail.
router = APIRouter(
    prefix="/groups",
    tags=["Groups"],
)

CurrentUser = Annotated[User, Depends(require_complete_profile)]
DbSession = Annotated[AsyncSession, Depends(get_db)]


# Browse accepts optional study filters and returns one page of listings.
# Invalid query parameters use FastAPI's standard 422 detail list.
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


# The body discriminator selects a study or language creation schema. Study
# creation returns 201 with the caller as creator and first member. A valid
# language payload reaches the explicit 501 response before any group write.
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


# Guided search requires a course, objectives and a weekly availability
# window. The service ranks existing listings and caps the result at 20.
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


# /me returns actual memberships across group types. Keep the literal /me
# and /search paths ahead of the parameterized group detail route.
@router.get(
    "/me",
    response_model=list[GroupResponse],
)
async def get_my_groups(
    current_user: CurrentUser, session: DbSession
) -> list[GroupResponse]:
    return await group_service.get_my_groups(session, current_user.id)


# Any caller who passes the common dependency can read a group by UUID.
# The response includes the current count and the caller's membership flag.
@router.get(
    "/{group_id}",
    response_model=GroupResponse,
)
async def get_group(group_id: UUID, current_user: CurrentUser, session: DbSession):
    return await group_service.get_group(session, group_id, current_user.id)


# The member list uses the shared access dependency and the group UUID.
# It exposes member, group and user IDs and join timestamps to eligible
# callers, including callers outside the group.
@router.get(
    "/{group_id}/members",
    response_model=list[GroupMemberResponse],
)
async def get_group_members(
    group_id: UUID, current_user: CurrentUser, session: DbSession
):
    return await group_service.get_group_members(session, group_id)


# Join creates a membership for the caller and returns that row with 201.
# Group lookup and the capacity and duplicate checks belong to the service.
@router.post(
    "/{group_id}/members",
    response_model=GroupMemberResponse,
    status_code=status.HTTP_201_CREATED,
)
async def join_group(group_id: UUID, current_user: CurrentUser, session: DbSession):
    return await group_service.join_group(session, current_user.id, group_id)


# Leave removes only the caller's membership. Success returns an empty 204,
# including when the service also deletes the group.
@router.delete(
    "/{group_id}/members/me",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def leave_group(
    group_id: UUID, current_user: CurrentUser, session: DbSession
) -> Response:
    await group_service.leave_group(session, current_user.id, group_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
