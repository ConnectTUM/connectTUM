import re
from datetime import  time
from uuid import UUID,uuid4

from fastapi import HTTPException, status
from sqlalchemy import select, delete, exists, func, or_
from sqlaclhemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.enums.group import GroupType
from app.models.group import Group
from app.models.group_member import GroupMember
from app.schemas.group import  StudyGroupCreate, GroupResponse, StudyGroupSearch

MAX_SEARCH_RESULTS = 20

def normalize_course(value:str) ->str:
    return re.sub(r"\s+", "", value).strip().lower()

def slot_covers(group_start: time, group_end: time, wanted_start: time, wanted_end: time) ->bool:
    return group_start <= wanted_start and group_end >= wanted_end

def _to_response(group: Group, member_count:int) -> GroupResponse:
    return (
        select(func.count(GroupMember.id))
        .where(GroupMember.group_id == Group.id)
        .correlate(Group)
        .scalar_subquery()
    )

def _member_count_subquery():
    return (
        select(func.count(GroupMember.id))
        .where(GroupMember.group_id == Group.id)
        .correlate(Group)
        .scalar_subquery()
    )

async def _count_members(session: AsyncSession, group_id: UUID) -> int:
    return await session.scalar(
        select(func.count(GroupMember.id)).where(GroupMember.group_id == group_id)
    ) or 0

async def create_study_group(session: AsyncSession, user_id: UUID, payload: StudyGroupCreate)-> GroupResponse:
    pass
    