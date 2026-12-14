"""Exercise group services against controlled session responses.

Check group and membership staging, flush order, join capacity boundaries
and constraint-specific conflict handling, and empty-group deletion. Browse
and membership tests inspect compiled PostgreSQL SQL without executing it.
Lock arguments and rollback calls describe service intent. Shared database
contention is outside these unit tests.
"""

import asyncio
from datetime import datetime, time, timezone
from unittest.mock import MagicMock
from uuid import uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy.dialects import postgresql
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.ext.asyncio import AsyncSession

from app.enums.group import GroupType
from app.enums.study import (
    AcademicAmbition,
    StudyObjective,
    CollaborationPreference,
    MeetingFormat,
)
from app.models.group import Group
from app.models.group_member import GroupMember
from app.schemas.group import GroupBrowse, StudyGroupCreate
from app.services import group as group_service
from app.services.group import normalize_course, slot_covers


@pytest.fixture
def session():
    """Populate IDs and timestamps on simulated refresh and record session calls."""
    session = MagicMock(spec=AsyncSession)

    async def fake_refresh(obj):
        now = datetime.now(timezone.utc)
        if isinstance(obj, GroupMember):
            obj.id = obj.id or uuid4()
            obj.joined_at = now
        else:
            obj.created_at = now
            obj.updated_at = now

    session.refresh.side_effect = fake_refresh
    return session


@pytest.fixture
def group():
    return Group(
        id=uuid4(),
        type=GroupType.STUDY,
        max_members=3,
        course_name="Linear Algebra",
        course_key="linear algebra",
        study_objectives=["exam_preparation"],
        academic_ambition="high_achievement",
        collaboration_preference="peer_collaboration",
        meeting_format="online",
        weekday=2,
        start_time=time(16),
        end_time=time(19),
    )


def make_payload(**overrides) -> StudyGroupCreate:
    """Build a valid study group for tests that vary one preference or limit."""
    data = {
        "type": "study",
        "course_name": "Linear Algebra",
        "study_objectives": ["exam_preparation"],
        "academic_ambition": "high_achievement",
        "collaboration_preference": "peer_collaboration",
        "meeting_format": "online",
        "weekday": 2,
        "start_time": "16:00",
        "end_time": "19:00",
        "max_members": 5,
    }
    data.update(overrides)
    return StudyGroupCreate(**data)


def added_objects(session):
    """Return staged ORM instances in session.add call order."""
    return [call.args[0] for call in session.add.call_args_list]


class FakeDbError(Exception):
    """Simulate the driver's named constraint violation diagnostic."""

    def __init__(self, constraint_name):
        super().__init__(f'violates unique constraint "{constraint_name}"')
        self.diag = MagicMock(constraint_name=constraint_name)


def integrity_error(constraint="uq_group_members_group_user"):
    return IntegrityError("INSERT INTO group_members ...", {}, FakeDbError(constraint))


@pytest.mark.parametrize(
    "raw,expected",
    [
        ("Linear Algebra", "linearalgebra"),
        ("  Linear   Algebra  ", "linearalgebra"),
        ("LINEAR ALGEBRA", "linearalgebra"),
        ("Linear\tAlgebra\n", "linearalgebra"),
        ("IN0001", "in0001"),
    ],
)
def test_normalize_course(raw, expected):
    assert normalize_course(raw) == expected


# A group's entire meeting must fit inside the requested window. A matching
# boundary is allowed, and partial overlap is insufficient.
@pytest.mark.parametrize(
    "group_slot,expected",
    [
        ((16, 19), False),  # starts earlier
        ((16, 20), False),  # exceeds both boundaries
        ((17, 19), True),  # identical window
        ((17, 20), False),  # ends later
        ((18, 20), False),  # starts too late
        ((16, 18), False),  # ends too early
        ((18, 19), True),  # inside the window
        ((12, 14), False),  # completely before
        ((20, 22), False),  # completely after
    ],
)
def test_slot_covers_student_17_to_19(group_slot, expected):
    start, end = group_slot
    assert slot_covers(time(start), time(end), time(17), time(19)) is expected


def test_slot_covers_handles_minutes():
    assert slot_covers(time(17, 15), time(18, 45), time(17), time(19)) is True
    assert slot_covers(time(17, 15), time(19, 15), time(17), time(19)) is False


def test_create_saves_group_and_creator_membership(session):
    user_id = uuid4()

    result = asyncio.run(
        group_service.create_study_group(
            session,
            user_id,
            make_payload(course_code="MA0901", description="Exam prep"),
        )
    )

    group, member = added_objects(session)
    assert isinstance(group, Group)
    assert isinstance(member, GroupMember)

    assert group.type == GroupType.STUDY
    assert group.course_name == "Linear Algebra"
    assert group.course_code == "MA0901"
    assert group.course_key == "linearalgebra"
    assert group.academic_ambition == "high_achievement"
    assert group.study_objectives == ["exam_preparation"]
    assert group.collaboration_preference == "peer_collaboration"
    assert group.meeting_format == "online"
    assert group.weekday == 2
    assert group.start_time == time(16)
    assert group.end_time == time(19)
    assert group.max_members == 5
    assert group.description == "Exam prep"
    assert group.created_by == user_id

    assert member.user_id == user_id
    assert member.group_id == group.id

    session.commit.assert_awaited_once()
    assert result.id == group.id
    assert result.member_count == 1
    assert result.is_member is True
    assert result.created_by == user_id


# Record session calls in one event list to check that the group is flushed
# before the membership is staged.
def test_create_flushes_group_before_adding_member(session):
    events = []
    session.add.side_effect = lambda obj: events.append(type(obj).__name__)

    async def flush():
        events.append("flush")

    session.flush.side_effect = flush

    asyncio.run(group_service.create_study_group(session, uuid4(), make_payload()))

    assert events == ["Group", "flush", "GroupMember"]


def test_create_normalizes_course_key(session):
    asyncio.run(
        group_service.create_study_group(
            session, uuid4(), make_payload(course_name="  LINEAR   algebra ")
        )
    )
    group = added_objects(session)[0]
    assert group.course_key == "linearalgebra"


def test_create_optional_fields_are_none(session):
    asyncio.run(group_service.create_study_group(session, uuid4(), make_payload()))
    group = added_objects(session)[0]
    assert group.course_code is None
    assert group.description is None


@pytest.mark.parametrize(
    "field,value",
    [
        *(("academic_ambition", v.value) for v in AcademicAmbition),
        *(("study_objectives", [v.value]) for v in StudyObjective),
        *(("collaboration_preference", v.value) for v in CollaborationPreference),
        *(("meeting_format", v.value) for v in MeetingFormat),
    ],
)
def test_create_stores_preferences_as_plain_values(session, field, value):
    overrides = {field: value}
    if field == "meeting_format" and value != "online":
        overrides["campus"] = "garching"
    asyncio.run(
        group_service.create_study_group(session, uuid4(), make_payload(**overrides))
    )
    assert getattr(added_objects(session)[0], field) == value


def test_create_does_not_swallow_database_errors(session):
    session.commit.side_effect = OperationalError("COMMIT", {}, Exception("db down"))

    with pytest.raises(OperationalError):
        asyncio.run(group_service.create_study_group(session, uuid4(), make_payload()))


def test_join_with_free_seats(session, group):
    user_id = uuid4()
    session.get.return_value = group
    session.scalar.return_value = 1  # 1 of 3

    member = asyncio.run(group_service.join_group(session, user_id, group.id))

    assert member.user_id == user_id
    assert member.group_id == group.id
    session.get.assert_awaited_once_with(Group, group.id, with_for_update=True)
    session.commit.assert_awaited_once()
    session.refresh.assert_awaited_once_with(member)


def test_join_takes_last_free_seat(session, group):
    session.get.return_value = group
    session.scalar.return_value = 2  # 2 of 3 -> one seat left

    member = asyncio.run(group_service.join_group(session, uuid4(), group.id))

    assert isinstance(member, GroupMember)
    session.commit.assert_awaited_once()


@pytest.mark.parametrize(
    "current_members", [3, 4]
)  # exactly full, and over-full (bad data)
def test_join_full_group_is_rejected(session, group, current_members):
    session.get.return_value = group
    session.scalar.return_value = current_members

    with pytest.raises(HTTPException) as exc:
        asyncio.run(group_service.join_group(session, uuid4(), group.id))

    assert exc.value.status_code == 409
    assert exc.value.detail == "Group is full"
    session.add.assert_not_called()
    session.commit.assert_not_awaited()
    session.rollback.assert_awaited_once()  # releases the row lock


def test_join_missing_group_is_404(session):
    session.get.return_value = None

    with pytest.raises(HTTPException) as exc:
        asyncio.run(group_service.join_group(session, uuid4(), uuid4()))

    assert exc.value.status_code == 404
    session.scalar.assert_not_awaited()
    session.add.assert_not_called()
    session.commit.assert_not_awaited()


# Inject the named uniqueness violation at commit to exercise duplicate
# translation and rollback without issuing a second join.
def test_join_twice_is_409(session, group):
    session.get.return_value = group
    session.scalar.return_value = 1
    session.commit.side_effect = integrity_error()

    with pytest.raises(HTTPException) as exc:
        asyncio.run(group_service.join_group(session, uuid4(), group.id))

    assert exc.value.status_code == 409
    assert "already a member" in exc.value.detail.lower()
    session.rollback.assert_awaited_once()


def test_join_unrelated_integrity_error_propagates(session, group):
    session.get.return_value = group
    session.scalar.return_value = 1
    session.commit.side_effect = integrity_error("some_other_constraint")

    with pytest.raises(IntegrityError):
        asyncio.run(group_service.join_group(session, uuid4(), group.id))

    session.rollback.assert_awaited_once()


def test_join_other_database_errors_are_not_turned_into_409(session, group):
    session.get.return_value = group
    session.scalar.return_value = 1
    session.commit.side_effect = OperationalError("COMMIT", {}, Exception("db down"))

    with pytest.raises(OperationalError):
        asyncio.run(group_service.join_group(session, uuid4(), group.id))


def test_join_treats_missing_count_as_zero(session, group):
    session.get.return_value = group
    session.scalar.return_value = None  # COUNT should never be NULL, but be safe

    member = asyncio.run(group_service.join_group(session, uuid4(), group.id))
    assert isinstance(member, GroupMember)


def test_leave_group(session, group):
    session.get.return_value = group
    session.scalar.return_value = 1
    session.execute.return_value = MagicMock(rowcount=1)

    asyncio.run(group_service.leave_group(session, uuid4(), group.id))

    session.commit.assert_awaited_once()


def test_leave_group_when_not_a_member_is_404(session, group):
    session.get.return_value = group
    session.execute.return_value = MagicMock(rowcount=0)

    with pytest.raises(HTTPException) as exc:
        asyncio.run(group_service.leave_group(session, uuid4(), group.id))

    assert exc.value.status_code == 404
    session.commit.assert_not_awaited()


# Compile the statement with PostgreSQL's dialect. Check the filter and page
# clauses and the escaped course input without running SQL.
def test_browse_builds_filtered_query(session, group):
    user_id = uuid4()
    group.created_at = group.updated_at = datetime.now(timezone.utc)
    session.execute.return_value = MagicMock(all=lambda: [(group, 2, False)])
    params = GroupBrowse(
        course=" Algebra%_ ",
        study_objectives=["exam_preparation"],
        academic_ambition="high_achievement",
        collaboration_preference="peer_collaboration",
        meeting_format="online",
        weekday=2,
        available_from="17:00",
        available_until="19:00",
        limit=10,
        offset=20,
    )
    results = asyncio.run(group_service.browse_groups(session, user_id, params))
    assert results[0].id == group.id
    assert results[0].member_count == 2
    stmt = session.execute.call_args.args[0]
    compiled = stmt.compile(dialect=postgresql.dialect())
    sql = str(compiled)
    assert "EXISTS" in sql
    assert "NOT (EXISTS" not in sql
    assert "group_members.user_id =" in sql
    assert "< groups.max_members" in sql
    assert "groups.course_key LIKE" in sql
    assert "lower(groups.course_code) LIKE" in sql
    assert "groups.academic_ambition =" in sql
    assert "groups.study_objectives &&" in sql
    assert "groups.weekday =" in sql
    assert "groups.start_time >=" in sql
    assert "groups.end_time <=" in sql
    assert "ORDER BY groups.created_at DESC, groups.id ASC" in sql
    assert "algebra/%/_" in compiled.params.values()
    assert user_id in compiled.params.values()
    assert 10 in compiled.params.values()
    assert 20 in compiled.params.values()
    session.commit.assert_not_awaited()


def test_browse_without_filters(session):
    session.execute.return_value = MagicMock(all=lambda: [])
    assert (
        asyncio.run(group_service.browse_groups(session, uuid4(), GroupBrowse())) == []
    )
    sql = str(session.execute.call_args.args[0].compile(dialect=postgresql.dialect()))
    assert "groups.type =" in sql
    assert "groups.course_key LIKE" not in sql
    assert "groups.weekday =" not in sql
    assert "groups.start_time >=" not in sql


# Supply a full group already joined by the caller to check row mapping. The
# test does not ask PostgreSQL to decide whether that row qualifies.
def test_browse_includes_full_joined_group(session, group):
    group.created_at = datetime.now(timezone.utc)
    group.updated_at = group.created_at
    user_id = uuid4()
    session.execute.return_value = MagicMock(
        all=lambda: [(group, group.max_members, True)]
    )
    result = asyncio.run(group_service.browse_groups(session, user_id, GroupBrowse()))[
        0
    ]
    assert result.is_member is True


# Exercise the staging entry point used by matching: two memberships and no
# designated creator. The caller retains transaction ownership.
def test_stage_study_group_two_members_without_commit(session):
    ids = [uuid4(), uuid4()]
    group = asyncio.run(group_service.stage_study_group(session, make_payload(), ids))
    assert group.created_by is None
    assert added_objects(session)[0] is group
    members = added_objects(session)[1:]
    assert [member.user_id for member in members] == ids
    assert all(member.group_id == group.id for member in members)
    session.flush.assert_awaited_once()
    session.commit.assert_not_awaited()
    session.rollback.assert_not_awaited()


# Reject empty, duplicate or over-capacity member sets and an absent creator
# before the first session write.
@pytest.mark.parametrize("case", ["empty", "duplicate", "capacity", "creator"])
def test_stage_rejects_invalid_initial_members(session, case):
    ids = [uuid4(), uuid4()]
    creator = None
    if case == "empty":
        ids = []
    elif case == "duplicate":
        ids = [ids[0], ids[0]]
    elif case == "capacity":
        ids.append(uuid4())
    else:
        creator = uuid4()
    with pytest.raises(ValueError):
        asyncio.run(
            group_service.stage_study_group(
                session, make_payload(max_members=2), ids, created_by=creator
            )
        )
    session.add.assert_not_called()
    session.flush.assert_not_awaited()
    session.commit.assert_not_awaited()


# The simulated delete succeeds in every case. The post-delete count determines
# whether group deletion is staged before the same commit.
@pytest.mark.parametrize("remaining", [0, 1, 2])
def test_leave_deletes_only_empty_group(session, group, remaining):
    session.get.return_value = group
    session.execute.return_value = MagicMock(rowcount=1)
    session.scalar.return_value = remaining
    asyncio.run(group_service.leave_group(session, uuid4(), group.id))
    session.get.assert_awaited_once_with(Group, group.id, with_for_update=True)
    if remaining == 0:
        session.delete.assert_awaited_once_with(group)
    else:
        session.delete.assert_not_awaited()
    session.commit.assert_awaited_once()


def test_leave_missing_group_rolls_back(session):
    session.get.return_value = None
    with pytest.raises(HTTPException) as exc:
        asyncio.run(group_service.leave_group(session, uuid4(), uuid4()))
    assert exc.value.status_code == 404
    session.rollback.assert_awaited_once()
    session.execute.assert_not_awaited()
    session.commit.assert_not_awaited()


def test_my_groups_filters_only_by_membership(session, group):
    user_id = uuid4()
    group.created_at = group.updated_at = datetime.now(timezone.utc)
    session.execute.return_value = MagicMock(all=lambda: [(group, group.max_members)])
    [result] = asyncio.run(group_service.get_my_groups(session, user_id))
    assert result.id == group.id
    assert result.is_member is True
    assert result.member_count == group.max_members
    compiled = session.execute.call_args.args[0].compile(dialect=postgresql.dialect())
    sql = str(compiled)
    assert "WHERE EXISTS" in sql
    assert "group_members.group_id = groups.id" in sql
    assert "group_members.user_id =" in sql
    assert user_id in compiled.params.values()
    assert "groups.type =" not in sql
    assert "< groups.max_members" not in sql
    assert "LIMIT" not in sql
    assert "ORDER BY groups.created_at DESC, groups.id ASC" in sql
    session.commit.assert_not_awaited()


def test_my_groups_empty(session):
    session.execute.return_value = MagicMock(all=lambda: [])
    assert asyncio.run(group_service.get_my_groups(session, uuid4())) == []
