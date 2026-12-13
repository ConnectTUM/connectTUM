import re
from collections.abc import Sequence
from datetime import time
from uuid import UUID, uuid4

from fastapi import HTTPException, status
from sqlalchemy import select, delete, exists, func, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.enums.group import GroupType
from app.models.group import Group
from app.models.group_member import GroupMember
from app.schemas.group import (
    GroupBrowse,
    StudyGroupCreate,
    GroupResponse,
    StudyGroupSearch,
)

MAX_SEARCH_RESULTS = 20
MEMBER_UNIQUE_CONSTRAINT = "uq_group_members_group_user"


def _violated_constraint(exc: IntegrityError) -> str | None:
    diag = getattr(exc.orig, "diag", None)
    return getattr(diag, "constraint_name", None)


def normalize_course(value: str) -> str:
    return re.sub(r"\s+", "", value).strip().lower()


def slot_covers(
    group_start: time, group_end: time, wanted_start: time, wanted_end: time
) -> bool:
    return wanted_start <= group_start and group_end <= wanted_end


def _to_response(group: Group, member_count: int, is_member: bool) -> GroupResponse:
    return GroupResponse.model_validate(group).model_copy(
        update={
            "member_count": member_count,
            "is_member": is_member,
        }
    )


def _member_count_subquery():
    return (
        select(func.count(GroupMember.id))
        .where(GroupMember.group_id == Group.id)
        .correlate(Group)
        .scalar_subquery()
    )


async def _count_members(session: AsyncSession, group_id: UUID) -> int:
    return (
        await session.scalar(
            select(func.count(GroupMember.id)).where(GroupMember.group_id == group_id)
        )
        or 0
    )


async def stage_study_group(
    session: AsyncSession,
    payload: StudyGroupCreate,
    member_ids: Sequence[UUID],
    *,
    created_by: UUID | None = None,
) -> Group:
    """Stage a group and its initial memberships without committing.

    The caller owns the transaction and must roll it back on failure.
    Matching callers must validate proposal state and consent separately.
    """
    if not member_ids or len(set(member_ids)) != len(member_ids):
        raise ValueError("Initial members must be nonempty and distinct")
    if len(member_ids) > payload.max_members:
        raise ValueError("Initial membership exceeds group capacity")
    if created_by is not None and created_by not in member_ids:
        raise ValueError("Creator must be an initial member")

    group = Group(
        id=uuid4(),
        type=GroupType.STUDY,
        description=payload.description,
        max_members=payload.max_members,
        course_code=payload.course_code,
        course_name=payload.course_name,
        course_key=normalize_course(payload.course_name),
        study_objectives=[objective.value for objective in payload.study_objectives],
        academic_ambition=payload.academic_ambition.value,
        collaboration_preference=payload.collaboration_preference.value,
        meeting_format=payload.meeting_format.value,
        campus=payload.campus,
        weekday=int(payload.weekday),
        start_time=payload.start_time,
        end_time=payload.end_time,
        created_by=created_by,
    )
    session.add(group)
    await session.flush()
    for member_id in member_ids:
        session.add(GroupMember(group_id=group.id, user_id=member_id))
    return group


async def create_study_group(
    session: AsyncSession, user_id: UUID, payload: StudyGroupCreate
) -> GroupResponse:
    group = await stage_study_group(session, payload, [user_id], created_by=user_id)
    await session.commit()
    await session.refresh(group)
    return _to_response(group, 1, True)


def _filter_preferences(stmt, params: GroupBrowse | StudyGroupSearch):
    if params.study_objectives:
        stmt = stmt.where(
            Group.study_objectives.overlap(
                [objective.value for objective in params.study_objectives]
            )
        )
    for field in ("academic_ambition", "collaboration_preference", "meeting_format"):
        value = getattr(params, field)
        if value is not None:
            stmt = stmt.where(getattr(Group, field) == value.value)
    if params.campus is not None:
        stmt = stmt.where(Group.campus == params.campus)
    return stmt


async def get_my_groups(session: AsyncSession, user_id: UUID) -> list[GroupResponse]:
    """Return all joined groups, independently of discovery filters and capacity."""
    member_count = _member_count_subquery()
    membership = exists().where(
        GroupMember.group_id == Group.id, GroupMember.user_id == user_id
    )
    stmt = (
        select(Group, member_count.label("member_count"))
        .where(membership)
        .order_by(Group.created_at.desc(), Group.id.asc())
    )
    rows = (await session.execute(stmt)).all()
    return [_to_response(group, count, True) for group, count in rows]


async def browse_groups(
    session: AsyncSession, user_id: UUID, params: GroupBrowse
) -> list[GroupResponse]:
    member_count = _member_count_subquery()
    already_member = exists().where(
        GroupMember.group_id == Group.id, GroupMember.user_id == user_id
    )
    stmt = select(
        Group, member_count.label("member_count"), already_member.label("is_member")
    ).where(
        Group.type == params.type,
        or_(member_count < Group.max_members, already_member),
    )
    if params.course is not None:
        key = normalize_course(params.course)
        stmt = stmt.where(
            or_(
                Group.course_key.contains(key, autoescape=True),
                func.lower(Group.course_code).contains(
                    params.course.lower(), autoescape=True
                ),
            )
        )
    stmt = _filter_preferences(stmt, params)
    if params.weekday is not None:
        stmt = stmt.where(Group.weekday == int(params.weekday))
    if params.available_from is not None and params.available_until is not None:
        stmt = stmt.where(
            Group.start_time >= params.available_from,
            Group.end_time <= params.available_until,
        )
    stmt = (
        stmt.order_by(Group.created_at.desc(), Group.id.asc())
        .limit(params.limit)
        .offset(params.offset)
    )
    rows = (await session.execute(stmt)).all()
    return [_to_response(group, count, member) for group, count, member in rows]


async def search_study_groups(
    session: AsyncSession, user_id: UUID, params: StudyGroupSearch
) -> list[GroupResponse]:
    key = normalize_course(params.course)
    member_count = _member_count_subquery()
    already_member = exists().where(
        GroupMember.group_id == Group.id, GroupMember.user_id == user_id
    )
    slot_length = Group.end_time - Group.start_time
    free_seats = Group.max_members - member_count
    stmt = (
        select(
            Group, member_count.label("member_count"), already_member.label("is_member")
        )
        .where(
            Group.type == GroupType.STUDY,
            or_(
                Group.course_key == key,
                func.lower(Group.course_code) == key,
            ),
            Group.weekday == int(params.weekday),
            Group.start_time >= params.available_from,
            Group.end_time <= params.available_until,
            or_(member_count < Group.max_members, already_member),
        )
        .order_by(slot_length.asc(), free_seats.asc(), Group.created_at.desc())
        .limit(MAX_SEARCH_RESULTS)
    )
    stmt = _filter_preferences(stmt, params)
    rows = (await session.execute(stmt)).all()
    return [_to_response(group, count, member) for group, count, member in rows]


async def get_group(
    session: AsyncSession, group_id: UUID, user_id: UUID
) -> GroupResponse:
    group = await session.get(Group, group_id)
    if group is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Group not found"
        )
    member = await session.scalar(
        select(
            exists().where(
                GroupMember.group_id == group_id, GroupMember.user_id == user_id
            )
        )
    )
    return _to_response(group, await _count_members(session, group_id), bool(member))


async def get_group_members(session: AsyncSession, group_id: UUID) -> list[GroupMember]:
    if await session.get(Group, group_id) is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Group not found"
        )
    result = await session.scalars(
        select(GroupMember)
        .where(GroupMember.group_id == group_id)
        .order_by(GroupMember.joined_at)
    )
    return list(result)


# creates new group member instance for group_member table and stores it, later member_count computed with sql count on group_member table
async def join_group(
    session: AsyncSession, user_id: UUID, group_id: UUID
) -> GroupMember:
    group = await session.get(Group, group_id, with_for_update=True)
    if group is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Group not found"
        )

    if await _count_members(session, group_id) >= group.max_members:
        await session.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="Group is full"
        )

    member = GroupMember(group_id=group_id, user_id=user_id)
    session.add(member)
    try:
        await session.commit()
    except IntegrityError as exc:
        await session.rollback()
        if _violated_constraint(exc) != MEMBER_UNIQUE_CONSTRAINT:
            raise
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Already a member of the group",
        ) from None
    await session.refresh(member)
    return member


async def leave_group(session: AsyncSession, user_id: UUID, group_id: UUID) -> None:
    # Serialize membership changes with join_group before checking emptiness.
    group = await session.get(Group, group_id, with_for_update=True)
    if group is None:
        await session.rollback()
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Not a member of the group"
        )

    result = await session.execute(
        delete(GroupMember).where(
            GroupMember.group_id == group_id, GroupMember.user_id == user_id
        )
    )
    if result.rowcount == 0:
        await session.rollback()
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Not a member of the group"
        )

    if await _count_members(session, group_id) == 0:
        await session.delete(group)
    await session.commit()
