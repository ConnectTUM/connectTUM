"""Discover group listings and manage membership in a caller-supplied session.

Membership rows supply counts and caller membership flags. The database
enforces group and user foreign keys, uniqueness of each membership pair,
minimum configured capacity, and study field and schedule checks. Initial
member selection, occupancy checks and deletion of empty groups belong to
the service. Creator attribution is independent of membership.

Reads issue queries without committing or reserving seats. Direct creation,
join and leave commit their writes. The request session rolls back any active
transaction when an exception propagates from a handler. Untranslated
SQLAlchemy failures become DATABASE_UNAVAILABLE (503) for OperationalError
or DATABASE_ERROR (500) for other SQLAlchemy errors.
"""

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
    """Read the driver-reported constraint name if diagnostics are available."""
    diag = getattr(exc.orig, "diag", None)
    return getattr(diag, "constraint_name", None)


def normalize_course(value: str) -> str:
    """Build a lookup key by removing all whitespace and lowercasing.

    Display names and codes keep their validated spelling and internal
    whitespace in storage. The group service derives the stored key from
    the name. Matching also uses this helper for its request key.

    Args:
        value: Course name or lookup text.

    Returns:
        The normalized string, with punctuation preserved.
    """
    return re.sub(r"\s+", "", value).strip().lower()


def slot_covers(
    group_start: time, group_end: time, wanted_start: time, wanted_end: time
) -> bool:
    """Check that the requested window contains the whole group slot.

    Args:
        group_start: Start of the group meeting.
        group_end: End of the group meeting.
        wanted_start: Earliest available time.
        wanted_end: Latest available time.

    Returns:
        True when both group boundaries fit, including equal boundaries.
        The inputs are assumed to be ordered, comparable times on one day.
        Discovery applies the same inequalities in SQL.
    """
    return wanted_start <= group_start and group_end <= wanted_end


def _to_response(group: Group, member_count: int, is_member: bool) -> GroupResponse:
    """Validate listing attributes and attach the caller's membership data."""
    return GroupResponse.model_validate(group).model_copy(
        update={
            "member_count": member_count,
            "is_member": is_member,
        }
    )


def _member_count_subquery():
    """Count all memberships for each outer group in a listing query."""
    return (
        select(func.count(GroupMember.id))
        .where(GroupMember.group_id == Group.id)
        .correlate(Group)
        .scalar_subquery()
    )


async def _count_members(session: AsyncSession, group_id: UUID) -> int:
    """Read one group's occupancy independently of any loaded ORM collection."""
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
    """Flush a new study group and add its initial memberships to the session.

    Validate initial membership before staging any writes. The explicit
    flush writes the group before its membership rows are added. It can
    also flush other pending work in the caller's session. Memberships
    are pending at return and their database constraints can still fail
    on a later flush or commit.

    The caller owns commit and rollback. Matching passes a revalidated
    group specification and participant user IDs with no designated creator.
    Its caller validates proposal state and consent and commits the group
    and memberships in the same transaction as the related matching writes.
    A failure before commit lets the caller roll back the entire transaction.

    Args:
        session: Session for the caller's transaction.
        payload: Validated study group specification.
        member_ids: Nonempty sequence of distinct local user IDs within capacity.
        created_by: Optional creator, who must be one of the initial members.

    Returns:
        The flushed group with its UUID available to the caller.

    Raises:
        ValueError: If there are no initial members, any ID repeats, the
            list exceeds capacity, or the given creator is outside the list.
        SQLAlchemyError: If the flush fails. Rollback is the caller's
            responsibility.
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
    """Commit a study group and its creator's membership together.

    The creation schema requires a display course name, unique objectives,
    a capacity of at least two and one ordered weekly meeting. Meeting times
    are local and same-day. Campus is required for in-person and hybrid
    meetings and must be null for online meetings. The course code and
    description are optional.

    Args:
        session: Request session whose transaction this service commits.
        user_id: Authenticated user ID, used for both creator and first member.
        payload: Validated study group data, including preferences and schedule.

    Returns:
        The refreshed group with an initial count of one and is_member true.

    Raises:
        SQLAlchemyError: If staging, commit or refresh fails.
        ValidationError: If the refreshed listing cannot be made into a response.
            Refresh and response validation run after commit, so the group
            and initial membership may already be persisted.
    """
    group = await stage_study_group(session, payload, [user_id], created_by=user_id)
    await session.commit()
    await session.refresh(group)
    return _to_response(group, 1, True)


def _filter_preferences(stmt, params: GroupBrowse | StudyGroupSearch):
    """Apply objective overlap and exact scalar filters shared by discovery.

    A nonempty objective list requires at least one common value using
    PostgreSQL array overlap. Supplied ambition, collaboration preference,
    format and campus each add an equality predicate. Campus compares
    the stored text directly and can be filtered independently of format.
    """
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
    """Return every group with a membership row for the caller.

    The membership predicate applies across group types and includes full
    groups. The query has no pagination or discovery filters. It orders by
    group creation time descending, then group UUID ascending.

    Args:
        session: Request session used for the read.
        user_id: User whose membership rows select the groups.

    Returns:
        Listings with their member counts and is_member true.
    """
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
    """Return a page of study listings with optional discovery filters.

    Match a supplied course as a literal substring of the stored name key
    or lowercased course code. The name comparison removes all whitespace
    from the query. The code comparison lowercases the validated query
    and preserves its internal whitespace. SQL LIKE metacharacters in
    the search text are escaped in both comparisons.

    A weekday filter requires equality. A supplied time window requires
    the whole meeting to fit, with inclusive boundaries. The time window
    can be supplied independently of the weekday. Preference filters
    combine with these predicates.

    Args:
        session: Request session used for the read.
        user_id: Caller whose existing membership can make a full group visible.
        params: Validated filters and page controls. Limit defaults to 20
            and accepts 1 through 100. Offset defaults to zero and is
            bounded by 2147483647.

    Returns:
        Listings that satisfy every applied filter and either have room or
        already include the caller. Results are ordered by creation time
        descending, then UUID ascending, before limit and offset are applied.
    """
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
    """Find study listings for an exact course and a requested weekly window.

    Compare the whitespace-free, lowercase input for equality with either
    the stored course name key or the SQL-lowercased course code. The code
    column retains its internal whitespace. Require the same weekday and
    containment of the entire meeting in the requested window, including
    equal boundaries. Apply the required objective overlap and any optional
    preference equalities. A group at or above capacity qualifies only
    if the caller is already a member and the other filters match.

    Args:
        session: Request session used for the read.
        user_id: Caller whose existing membership can make a full group visible.
        params: Validated course, objectives, availability and optional preferences.

    Returns:
        Up to 20 eligible listings ordered by shortest meeting duration,
        then fewest free seats, then newest creation time. Fully tied rows
        have no additional sort key. Search has no offset or seat reservation.
    """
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
    """Read a group by UUID regardless of its type, capacity or membership.

    The listing, membership flag and count come from separate unlocked
    reads. Concurrent changes can affect what each query sees.

    Args:
        session: Request session used for the reads.
        group_id: Group to retrieve.
        user_id: Caller used to compute is_member.

    Returns:
        The listing with the membership count and caller's membership flag.

    Raises:
        HTTPException: HTTP 404 with detail "Group not found" if the lookup misses.
    """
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
    """Read the membership rows of an existing group.

    Args:
        session: Request session used for the reads.
        group_id: Group whose members are listed. The service checks group
            existence and performs no caller membership check.

    Returns:
        Membership rows ordered by joined_at ascending. Equal timestamps
        have no additional sort key. An existing empty group gives an empty list.

    Raises:
        HTTPException: HTTP 404 with detail "Group not found" if the lookup misses.
    """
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


async def join_group(
    session: AsyncSession, user_id: UUID, group_id: UUID
) -> GroupMember:
    """Lock a group, enforce capacity and commit the caller's membership.

    Join and leave acquire FOR UPDATE on the same group row before changing
    memberships. Capacity depends on writers using this protocol. The
    database enforces uniqueness of the group and user pair separately.
    Join applies to any stored group type. Capacity is checked first, so an
    existing member gets "Group is full" if the group is at or above capacity.
    The full and commit-time integrity error paths roll back before raising.

    Args:
        session: Request session that holds the row lock until transaction end.
        user_id: Authenticated user to add.
        group_id: Group to join.

    Returns:
        The committed membership row after refresh.

    Raises:
        HTTPException: HTTP 404 with detail "Group not found" for a missing
            group. HTTP 409 with "Group is full" at capacity, or with
            "Already a member of the group" when commit reports
            uq_group_members_group_user through driver diagnostics.
        SQLAlchemyError: Other persistence failures propagate. A refresh
            failure occurs after commit and can leave the membership in place.
    """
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
    """Remove the caller's membership and delete the group if it becomes empty.

    Use the same group row lock as join and commit both deletions in the
    same transaction when the last member leaves. If other members remain,
    the group keeps its creator attribution even when the creator is leaving.
    Account deletion clears creator references through the foreign key and
    can leave an empty group when memberships disappear through a cascade.

    Args:
        session: Request session whose transaction this service commits.
        user_id: Authenticated user whose membership is removed.
        group_id: Group to leave.

    Raises:
        HTTPException: HTTP 404 with detail "Not a member of the group"
            for a missing group or membership. Both paths roll back.
        SQLAlchemyError: If a database operation fails.
    """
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
