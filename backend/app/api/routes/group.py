from uuid import UUID

from fastapi import APIRouter, HTTPException, status

from app.schemas.group import GroupCreate, GroupResponse
from app.schemas.group_member import GroupMemberResponse


router = APIRouter(
    prefix="/groups",
    tags=["Groups"],
)


@router.get(
    "",
    response_model=list[GroupResponse],
)
async def get_groups():
    raise HTTPException(status_code=501)


@router.post(
    "",
    response_model=GroupResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_group(group: GroupCreate):
    raise HTTPException(status_code=501)


@router.get(
    "/{group_id}",
    response_model=GroupResponse,
)
async def get_group(group_id: UUID):
    raise HTTPException(status_code=501)


@router.get(
    "/{group_id}/members",
    response_model=list[GroupMemberResponse],
)
async def get_group_members(group_id: UUID):
    raise HTTPException(status_code=501)


@router.post(
    "/{group_id}/members",
    response_model=GroupMemberResponse,
    status_code=status.HTTP_201_CREATED,
)
async def join_group(group_id: UUID):
    raise HTTPException(status_code=501)


@router.delete(
    "/{group_id}/members/me",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def leave_group(group_id: UUID):
    raise HTTPException(status_code=501)
