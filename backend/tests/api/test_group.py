"""Exercise group HTTP routes through the real services with a session double.

Cover study creation and validation, join and leave outcomes, member counts,
browse and guided search responses, and the caller's membership list. Profile
and bearer dependencies use synthetic identities to check onboarding and the
administrator exemption. Stubbed counts and query rows test HTTP behavior
without testing lock contention around capacity checks or executing the
queries that filter and order results.
"""

from datetime import datetime, time, timezone
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import auth as core_auth
from app.db.session import get_db
from app.enums.group import GroupType
from app.enums.study import (
    AcademicAmbition,
    StudyObjective,
    CollaborationPreference,
    MeetingFormat,
)
from app.enums.user import UserRole, UserStatus
from app.main import app
from app.models.group import Group
from app.models.group_member import GroupMember
from app.models.profile import Profile
from app.models.user import User
from app.schemas.supabase_auth import SupabaseUser

HEADERS = {"Authorization": "Bearer test-access-token"}

VALID = {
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

SEARCH = {
    "course": "linear algebra",
    "study_objectives": ["exam_preparation"],
    "weekday": 2,
    "available_from": "17:00",
    "available_until": "19:00",
}


@pytest.fixture
def user():
    return User(
        id=uuid4(),
        email="student@tum.de",
        role=UserRole.STUDENT,
        status=UserStatus.ACTIVE,
    )


@pytest.fixture
def profile(user):
    return Profile(
        id=user.id,
        first_name="Test",
        last_name="Student",
        degree_program="Information Systems",
        degree_level="Bachelor",
        semester=5,
        native_language="Turkish",
    )


@pytest.fixture
def db(user, profile):
    """Hold synthetic ORM records keyed by model and primary key."""
    return {(User, user.id): user, (Profile, user.id): profile}


@pytest.fixture
def group(db):
    """Register a group in the fixture's lookup table for ID-based requests."""
    now = datetime.now(timezone.utc)
    g = Group(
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
        created_at=now,
        updated_at=now,
    )
    db[(Group, g.id)] = g
    return g


@pytest.fixture
def session(db):
    """Read fixture records and simulate database-populated fields on refresh."""
    session = MagicMock(spec=AsyncSession)

    async def get_record(model, identifier, **kwargs):
        return db.get((model, identifier))

    async def fake_refresh(obj):
        now = datetime.now(timezone.utc)
        if isinstance(obj, GroupMember):
            obj.id = obj.id or uuid4()
            obj.joined_at = now
        else:
            obj.created_at = now
            obj.updated_at = now

    session.get.side_effect = get_record
    session.refresh.side_effect = fake_refresh
    return session


@pytest.fixture
def client(session, user, monkeypatch):
    """Use the main app with a synthetic Supabase principal.

    Remove the request session override after lifespan exits. Pytest
    restores the identity lookup patch.
    """
    monkeypatch.setattr(
        core_auth,
        "get_current_auth_user",
        AsyncMock(
            return_value=SupabaseUser(
                id=user.id,
                email=user.email,
                email_confirmed_at=datetime.now(timezone.utc),
            )
        ),
    )

    async def override_get_db():
        yield session

    app.dependency_overrides[get_db] = override_get_db
    try:
        with TestClient(app) as test_client:
            yield test_client
    finally:
        app.dependency_overrides.pop(get_db, None)


def without(data: dict, key: str) -> dict:
    return {k: v for k, v in data.items() if k != key}


def test_create_study_group(client, session, user):
    response = client.post("/api/v1/groups", json=VALID, headers=HEADERS)

    assert response.status_code == 201, response.text
    data = response.json()
    assert data["type"] == "study"
    assert data["course_name"] == "Linear Algebra"
    for field in (
        "study_objectives",
        "academic_ambition",
        "collaboration_preference",
        "meeting_format",
    ):
        assert data[field] == VALID[field]
    assert data["weekday"] == 2
    assert data["start_time"] == "16:00:00"
    assert data["end_time"] == "19:00:00"
    assert data["max_members"] == 5
    assert data["member_count"] == 1
    assert data["is_member"] is True
    assert data["created_by"] == str(user.id)

    added = [c.args[0] for c in session.add.call_args_list]
    assert any(isinstance(o, GroupMember) and o.user_id == user.id for o in added)
    session.commit.assert_awaited_once()


# Exercise each enum through the HTTP request model and service response.
@pytest.mark.parametrize(
    "field,value",
    [
        *(("academic_ambition", v.value) for v in AcademicAmbition),
        *(("study_objectives", [v.value]) for v in StudyObjective),
        *(("collaboration_preference", v.value) for v in CollaborationPreference),
        *(("meeting_format", v.value) for v in MeetingFormat),
    ],
)
def test_create_accepts_every_preference(client, field, value):
    payload = {**VALID, field: value}
    if payload["meeting_format"] != "online":
        payload["campus"] = "garching"
    response = client.post("/api/v1/groups", json=payload, headers=HEADERS)
    assert response.status_code == 201, response.text
    assert response.json()[field] == value


@pytest.mark.parametrize(
    "overrides",
    [
        {"start_time": "16:00:00", "end_time": "19:00:00"},  # seconds included
        {"start_time": "08:15", "end_time": "09:45"},  # quarter hours
        {"weekday": 1},  # Monday
        {"weekday": 7},  # Sunday
        {"max_members": 2},  # smallest allowed group
        {"course_code": "MA0901", "description": "Weekly exam prep"},
        {"course_code": None, "description": None},
    ],
)
def test_create_accepts_valid_variants(client, overrides):
    response = client.post(
        "/api/v1/groups", json={**VALID, **overrides}, headers=HEADERS
    )
    assert response.status_code == 201, response.text


def test_create_strips_whitespace(client, session):
    response = client.post(
        "/api/v1/groups",
        json={**VALID, "course_name": "   Linear Algebra   "},
        headers=HEADERS,
    )
    assert response.status_code == 201, response.text
    assert response.json()["course_name"] == "Linear Algebra"


# Vary types, bounds, enum values and cross-field combinations against an
# otherwise valid group. Validation must stop before writes.
@pytest.mark.parametrize(
    "overrides",
    [
        pytest.param({"study_objectives": ["chill"]}, id="unknown_objective"),
        pytest.param(
            {"academic_ambition": "Good Grades"}, id="ambition_label_not_value"
        ),
        pytest.param({"academic_ambition": None}, id="ambition_null"),
        pytest.param({"weekday": 0}, id="weekday_0"),
        pytest.param({"weekday": 8}, id="weekday_8"),
        pytest.param({"weekday": "tuesday"}, id="weekday_name"),
        pytest.param(
            {"start_time": "19:00", "end_time": "17:00"}, id="end_before_start"
        ),
        pytest.param({"start_time": "17:00", "end_time": "17:00"}, id="zero_length"),
        pytest.param(
            {"start_time": "23:00", "end_time": "01:00"}, id="crosses_midnight"
        ),
        pytest.param({"start_time": "25:00"}, id="invalid_hour"),
        pytest.param({"end_time": "not-a-time"}, id="garbage_time"),
        pytest.param({"max_members": 1}, id="max_members_1"),
        pytest.param({"max_members": 0}, id="max_members_0"),
        pytest.param({"max_members": -3}, id="max_members_negative"),
        pytest.param({"course_name": ""}, id="empty_course"),
        pytest.param({"course_name": "    "}, id="blank_course"),
        pytest.param({"course_name": "x" * 151}, id="course_too_long"),
        pytest.param({"course_code": "x" * 51}, id="code_too_long"),
        pytest.param({"status": "open"}, id="unknown_field"),
        pytest.param({"type": "party"}, id="unknown_type"),
    ],
)
def test_create_rejects_invalid_input(client, session, overrides):
    response = client.post(
        "/api/v1/groups", json={**VALID, **overrides}, headers=HEADERS
    )

    assert response.status_code == 422, response.text
    session.add.assert_not_called()
    session.commit.assert_not_awaited()


@pytest.mark.parametrize(
    "missing",
    [
        "type",
        "course_name",
        "study_objectives",
        "academic_ambition",
        "collaboration_preference",
        "meeting_format",
        "weekday",
        "start_time",
        "end_time",
        "max_members",
    ],
)
def test_create_rejects_missing_required_field(client, session, missing):
    response = client.post(
        "/api/v1/groups", json=without(VALID, missing), headers=HEADERS
    )

    assert response.status_code == 422, response.text
    session.add.assert_not_called()


def test_create_rejects_empty_body(client):
    assert client.post("/api/v1/groups", json={}, headers=HEADERS).status_code == 422


def test_create_language_group_not_implemented(client):
    response = client.post(
        "/api/v1/groups",
        json={
            "type": "language",
            "max_members": 4,
            "language": "German",
            "offered_level": "B2",
            "desired_level": "C1",
        },
        headers=HEADERS,
    )
    assert response.status_code == 501


def test_create_requires_auth(client, session):
    response = client.post("/api/v1/groups", json=VALID)

    assert response.status_code in (401, 403)
    session.add.assert_not_called()


def test_join_group(client, session, group, user):
    session.scalar.return_value = 1

    response = client.post(f"/api/v1/groups/{group.id}/members", headers=HEADERS)

    assert response.status_code == 201, response.text
    data = response.json()
    assert data["group_id"] == str(group.id)
    assert data["user_id"] == str(user.id)
    assert "joined_at" in data
    session.commit.assert_awaited_once()


def test_join_last_seat(client, session, group):
    session.scalar.return_value = group.max_members - 1

    response = client.post(f"/api/v1/groups/{group.id}/members", headers=HEADERS)

    assert response.status_code == 201, response.text


def test_join_full_group(client, session, group):
    session.scalar.return_value = group.max_members

    response = client.post(f"/api/v1/groups/{group.id}/members", headers=HEADERS)

    assert response.status_code == 409
    assert response.json()["detail"] == "Group is full"
    session.add.assert_not_called()


def test_join_twice(client, session, group):
    session.scalar.return_value = 1
    db_error = Exception('violates unique constraint "uq_group_members_group_user"')
    db_error.diag = MagicMock(constraint_name="uq_group_members_group_user")
    session.commit.side_effect = IntegrityError("INSERT", {}, db_error)

    response = client.post(f"/api/v1/groups/{group.id}/members", headers=HEADERS)

    assert response.status_code == 409
    assert "already a member" in response.json()["detail"].lower()


def test_join_unknown_group(client, session):
    response = client.post(f"/api/v1/groups/{uuid4()}/members", headers=HEADERS)

    assert response.status_code == 404
    session.add.assert_not_called()


def test_join_invalid_group_id(client):
    response = client.post("/api/v1/groups/not-a-uuid/members", headers=HEADERS)
    assert response.status_code == 422


def test_join_requires_auth(client, group):
    response = client.post(f"/api/v1/groups/{group.id}/members")
    assert response.status_code in (401, 403)


# ---------------------------------------------------------------- leave


def test_leave_group(client, session, group):
    session.execute.return_value = MagicMock(rowcount=1)
    session.scalar.return_value = 1

    response = client.delete(f"/api/v1/groups/{group.id}/members/me", headers=HEADERS)

    assert response.status_code == 204
    assert response.content == b""
    session.commit.assert_awaited_once()


def test_leave_group_not_member(client, session, group):
    session.execute.return_value = MagicMock(rowcount=0)

    response = client.delete(f"/api/v1/groups/{group.id}/members/me", headers=HEADERS)

    assert response.status_code == 404
    session.commit.assert_not_awaited()


def test_get_group_includes_member_count(client, session, group):
    session.scalar.side_effect = [True, 2]

    response = client.get(f"/api/v1/groups/{group.id}", headers=HEADERS)

    assert response.status_code == 200, response.text
    assert response.json()["member_count"] == 2
    assert response.json()["is_member"] is True


def test_get_unknown_group(client):
    assert client.get(f"/api/v1/groups/{uuid4()}", headers=HEADERS).status_code == 404


def test_search_route_is_not_swallowed_by_group_id(client, session):
    session.execute = AsyncMock(return_value=MagicMock(all=lambda: []))

    response = client.get("/api/v1/groups/search", params=SEARCH, headers=HEADERS)

    assert response.status_code == 200, response.text
    assert response.json() == []


# The session supplies the matching row and projected count. The test observes
# serialization. The query in backend/app/services/group.py filters by
# course, objectives and availability, then orders by shortest meeting,
# fewest free seats and newest creation time. This fixture supplies the
# results without exercising those rules.
def test_search_returns_groups_with_member_count(client, session, group):
    session.execute = AsyncMock(return_value=MagicMock(all=lambda: [(group, 2, False)]))

    response = client.get("/api/v1/groups/search", params=SEARCH, headers=HEADERS)

    assert response.status_code == 200, response.text
    [result] = response.json()
    assert result["id"] == str(group.id)
    assert result["member_count"] == 2


@pytest.mark.parametrize(
    "overrides",
    [
        pytest.param(
            {"available_from": "19:00", "available_until": "17:00"}, id="reversed"
        ),
        pytest.param(
            {"available_from": "17:00", "available_until": "17:00"}, id="zero_length"
        ),
        pytest.param({"study_objectives": ["chill"]}, id="unknown_objective"),
        pytest.param({"weekday": 9}, id="bad_weekday"),
        pytest.param({"course": ""}, id="empty_course"),
        pytest.param({"page": "2"}, id="unknown_param"),
    ],
)
def test_search_rejects_invalid_input(client, overrides):
    response = client.get(
        "/api/v1/groups/search", params={**SEARCH, **overrides}, headers=HEADERS
    )
    assert response.status_code == 422, response.text


@pytest.mark.parametrize("missing", list(SEARCH))
def test_search_rejects_missing_param(client, missing):
    response = client.get(
        "/api/v1/groups/search", params=without(SEARCH, missing), headers=HEADERS
    )
    assert response.status_code == 422, response.text


def test_search_requires_auth(client):
    response = client.get("/api/v1/groups/search", params=SEARCH)
    assert response.status_code in (401, 403)


# Apply the same authorization expectation across routes for both a missing
# profile row and a present but incomplete profile. The member-list case
# checks the profile gate. The production list is available to eligible
# callers outside the group.
@pytest.mark.parametrize(
    ("method", "path", "kwargs"),
    [
        ("GET", "/api/v1/groups", {}),
        ("POST", "/api/v1/groups", {"json": VALID}),
        ("GET", "/api/v1/groups/search", {"params": SEARCH}),
        ("GET", "/api/v1/groups/me", {}),
        ("GET", "/api/v1/groups/{group_id}", {}),
        ("GET", "/api/v1/groups/{group_id}/members", {}),
        ("POST", "/api/v1/groups/{group_id}/members", {}),
        ("DELETE", "/api/v1/groups/{group_id}/members/me", {}),
    ],
)
@pytest.mark.parametrize("missing_profile", [True, False])
def test_group_endpoints_require_complete_profile(
    client, session, db, user, profile, group, method, path, kwargs, missing_profile
):
    if missing_profile:
        db.pop((Profile, user.id))
    else:
        profile.semester = None

    response = client.request(
        method, path.format(group_id=group.id), headers=HEADERS, **kwargs
    )

    assert response.status_code == 403, response.text
    assert response.json() == {
        "code": "PROFILE_COMPLETION_REQUIRED",
        "detail": "Complete your profile before continuing",
    }
    session.add.assert_not_called()
    session.flush.assert_not_awaited()
    session.commit.assert_not_awaited()
    session.execute.assert_not_awaited()
    session.scalar.assert_not_awaited()
    session.scalars.assert_not_awaited()


def test_admin_can_access_groups_without_complete_profile(client, session, db, user):
    user.role = UserRole.ADMIN
    db.pop((Profile, user.id))
    session.execute = AsyncMock(return_value=MagicMock(all=lambda: []))

    response = client.get("/api/v1/groups/search", params=SEARCH, headers=HEADERS)

    assert response.status_code == 200, response.text
    assert response.json() == []
    session.get.assert_awaited_once_with(User, user.id)


def test_group_onboarding_does_not_replace_authentication(client, session, db, user):
    db.pop((Profile, user.id))

    response = client.post("/api/v1/groups", json=VALID)

    assert response.status_code == 401
    assert response.json()["code"] == "MISSING_ACCESS_TOKEN"
    assert response.headers["WWW-Authenticate"] == "Bearer"
    session.get.assert_not_awaited()
    session.add.assert_not_called()
    session.commit.assert_not_awaited()


def test_browse_returns_groups(client, session, group):
    session.execute.return_value = MagicMock(all=lambda: [(group, 2, False)])
    response = client.get("/api/v1/groups", headers=HEADERS)
    assert response.status_code == 200, response.text
    [result] = response.json()
    assert result["id"] == str(group.id)
    assert result["member_count"] == 2


def test_browse_accepts_filters(client, session):
    session.execute.return_value = MagicMock(all=lambda: [])
    response = client.get(
        "/api/v1/groups",
        params={**SEARCH, "type": "study", "limit": 10, "offset": 20},
        headers=HEADERS,
    )
    assert response.status_code == 200, response.text
    assert response.json() == []


@pytest.mark.parametrize(
    "params", [{"limit": 101}, {"available_from": "17:00"}, {"unknown": "x"}]
)
def test_browse_rejects_invalid_query(client, session, params):
    response = client.get("/api/v1/groups", params=params, headers=HEADERS)
    assert response.status_code == 422, response.text
    session.execute.assert_not_awaited()


def test_browse_requires_auth(client, session):
    response = client.get("/api/v1/groups")
    assert response.status_code == 401
    session.execute.assert_not_awaited()


def test_admin_can_browse_without_profile(client, session, db, user):
    user.role = UserRole.ADMIN
    db.pop((Profile, user.id))
    session.execute.return_value = MagicMock(all=lambda: [])
    response = client.get("/api/v1/groups", headers=HEADERS)
    assert response.status_code == 200, response.text
    assert response.json() == []


def test_my_groups_returns_full_membership(client, session, group):
    session.execute.return_value = MagicMock(all=lambda: [(group, group.max_members)])
    response = client.get("/api/v1/groups/me", headers=HEADERS)
    assert response.status_code == 200, response.text
    [result] = response.json()
    assert result["id"] == str(group.id)
    assert result["member_count"] == group.max_members
    assert result["is_member"] is True
    session.commit.assert_not_awaited()


def test_my_groups_empty(client, session):
    session.execute.return_value = MagicMock(all=lambda: [])
    response = client.get("/api/v1/groups/me", headers=HEADERS)
    assert response.status_code == 200, response.text
    assert response.json() == []


def test_my_groups_requires_auth(client, session):
    response = client.get("/api/v1/groups/me")
    assert response.status_code == 401
    session.execute.assert_not_awaited()
