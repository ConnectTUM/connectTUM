"""Exercise self-service profile routes with synthetic identity and ORM objects.

Check bearer and local account failures, response fields, partial updates and
the progression from incomplete to complete. Completed students cannot clear
mandatory fields in the cases exercised, while administrators can. The
session double returns the same objects across requests, so these checks
observe in-memory changes and commit calls rather than persisted state.
"""

from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import auth as core_auth
from app.core.errors import APIError, ErrorCode
from app.db.session import get_db
from app.enums.user import UserRole, UserStatus
from app.main import app
from app.models.profile import Profile
from app.models.user import User
from app.schemas.supabase_auth import SupabaseUser


@pytest.fixture
def session():
    return MagicMock(spec=AsyncSession)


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
    now = datetime.now(timezone.utc)

    return Profile(
        id=user.id,
        first_name="Test",
        last_name="Student",
        degree_program="Information Systems",
        degree_level="Bachelor",
        semester=5,
        bio="Original biography",
        native_language="Turkish",
        learning_languages=None,
        academic_goals=None,
        created_at=now,
        updated_at=now,
    )


@pytest.fixture
def mock_auth(user, monkeypatch):
    """Supply the upstream identity and let tests inject lookup failures."""
    authentication = AsyncMock(
        return_value=SupabaseUser(
            id=user.id,
            email=user.email,
            email_confirmed_at=datetime.now(timezone.utc),
        )
    )

    monkeypatch.setattr(
        core_auth,
        "get_current_auth_user",
        authentication,
    )

    return authentication


@pytest.fixture
def client(session, user, profile, mock_auth):
    """Share fixture ORM records across requests in one test.

    Remove the request session override after the main app's lifespan
    exits.
    """

    async def override_get_db():
        yield session

    async def get_record(model, identifier, **kwargs):
        if identifier != user.id:
            return None

        if model is User:
            return user

        if model is Profile:
            return profile

        return None

    session.get.side_effect = get_record

    app.dependency_overrides[get_db] = override_get_db

    try:
        with TestClient(app) as test_client:
            yield test_client
    finally:
        app.dependency_overrides.pop(get_db, None)


@pytest.fixture
def headers():
    return {"Authorization": "Bearer test-access-token"}


def test_get_profile(client, headers, profile, mock_auth):
    response = client.get(
        "/api/v1/profiles/me",
        headers=headers,
    )

    assert response.status_code == 200

    data = response.json()

    assert data["id"] == str(profile.id)
    assert data["first_name"] == profile.first_name
    assert data["last_name"] == profile.last_name
    assert data["degree_program"] == profile.degree_program
    assert data["is_complete"] is True

    mock_auth.assert_awaited_once_with("test-access-token")


def test_update_profile(client, headers, session, profile):
    response = client.patch(
        "/api/v1/profiles/me",
        headers=headers,
        json={
            "bio": "Updated biography",
            "semester": 6,
        },
    )

    assert response.status_code == 200
    assert response.json()["bio"] == "Updated biography"
    assert response.json()["semester"] == 6

    assert profile.bio == "Updated biography"
    assert profile.semester == 6

    session.commit.assert_awaited_once()
    session.refresh.assert_awaited_once_with(profile)


def test_partial_update_preserves_fields(client, headers):
    original = client.get(
        "/api/v1/profiles/me",
        headers=headers,
    ).json()

    response = client.patch(
        "/api/v1/profiles/me",
        headers=headers,
        json={"bio": "Updated biography"},
    )

    assert response.status_code == 200
    assert response.json() == (original | {"bio": "Updated biography"})


@pytest.mark.parametrize("method", ["GET", "PATCH"])
def test_missing_access_token(client, mock_auth, session, method):
    response = client.request(
        method,
        "/api/v1/profiles/me",
        json={} if method == "PATCH" else None,
    )

    assert response.status_code == 401
    assert response.json() == {
        "code": "MISSING_ACCESS_TOKEN",
        "detail": "Missing access token",
    }
    assert response.headers["www-authenticate"] == "Bearer"

    mock_auth.assert_not_awaited()
    session.get.assert_not_awaited()
    session.commit.assert_not_awaited()


@pytest.mark.parametrize("method", ["GET", "PATCH"])
def test_invalid_access_token(client, mock_auth, session, method):
    mock_auth.side_effect = APIError(ErrorCode.INVALID_ACCESS_TOKEN)

    response = client.request(
        method,
        "/api/v1/profiles/me",
        headers={"Authorization": "Bearer invalid-token"},
        json={} if method == "PATCH" else None,
    )

    assert response.status_code == 401
    assert response.json() == {
        "code": "INVALID_ACCESS_TOKEN",
        "detail": "Invalid or expired access token",
    }
    assert response.headers["www-authenticate"] == "Bearer"

    mock_auth.assert_awaited_once_with("invalid-token")
    session.get.assert_not_awaited()
    session.commit.assert_not_awaited()


@pytest.mark.parametrize("method", ["GET", "PATCH"])
def test_unsupported_authentication_scheme(
    client,
    mock_auth,
    session,
    method,
):
    response = client.request(
        method,
        "/api/v1/profiles/me",
        headers={"Authorization": "Basic test-token"},
        json={} if method == "PATCH" else None,
    )

    assert response.status_code == 401
    assert response.json() == {
        "code": "INVALID_ACCESS_TOKEN",
        "detail": "Invalid or expired access token",
    }
    assert response.headers["www-authenticate"] == "Bearer"

    mock_auth.assert_not_awaited()
    session.get.assert_not_awaited()
    session.commit.assert_not_awaited()


@pytest.mark.parametrize("method", ["GET", "PATCH"])
def test_bearer_scheme_without_token(
    client,
    mock_auth,
    session,
    method,
):
    response = client.request(
        method,
        "/api/v1/profiles/me",
        headers={"Authorization": "Bearer"},
        json={} if method == "PATCH" else None,
    )

    assert response.status_code == 401
    assert response.json() == {
        "code": "MISSING_ACCESS_TOKEN",
        "detail": "Missing access token",
    }
    assert response.headers["www-authenticate"] == "Bearer"

    mock_auth.assert_not_awaited()
    session.get.assert_not_awaited()
    session.commit.assert_not_awaited()


@pytest.mark.parametrize("method", ["GET", "PATCH"])
def test_unregistered_application_user(client, headers, session, method):
    session.get.side_effect = None
    session.get.return_value = None

    response = client.request(
        method,
        "/api/v1/profiles/me",
        headers=headers,
        json={} if method == "PATCH" else None,
    )

    assert response.status_code == 403
    assert response.json() == {
        "code": "ACCOUNT_VERIFICATION_REQUIRED",
        "detail": "Complete account verification before continuing",
    }
    assert "www-authenticate" not in response.headers

    session.commit.assert_not_awaited()


@pytest.mark.parametrize("method", ["GET", "PATCH"])
def test_banned_user(client, headers, user, session, method):
    user.status = UserStatus.BANNED

    response = client.request(
        method,
        "/api/v1/profiles/me",
        headers=headers,
        json={} if method == "PATCH" else None,
    )

    assert response.status_code == 403
    assert response.json() == {
        "code": "ACCOUNT_BANNED",
        "detail": "Account is banned",
    }
    assert "www-authenticate" not in response.headers

    session.commit.assert_not_awaited()


@pytest.mark.parametrize("method", ["GET", "PATCH"])
def test_suspended_user(client, headers, user, session, method):
    user.status = UserStatus.SUSPENDED
    user.suspended_until = datetime.now(timezone.utc) + timedelta(hours=1)

    response = client.request(
        method,
        "/api/v1/profiles/me",
        headers=headers,
        json={} if method == "PATCH" else None,
    )

    assert response.status_code == 403
    assert response.json() == {
        "code": "ACCOUNT_SUSPENDED",
        "detail": "Account is suspended",
    }
    assert "www-authenticate" not in response.headers

    session.commit.assert_not_awaited()


def test_indefinitely_suspended_user(client, headers, user):
    user.status = UserStatus.SUSPENDED
    user.suspended_until = None

    response = client.get(
        "/api/v1/profiles/me",
        headers=headers,
    )

    assert response.status_code == 403
    assert response.json() == {
        "code": "ACCOUNT_SUSPENDED",
        "detail": "Account is suspended",
    }
    assert "www-authenticate" not in response.headers


def test_expired_suspension(client, headers, user):
    user.status = UserStatus.SUSPENDED
    user.suspended_until = datetime.now(timezone.utc) - timedelta(hours=1)

    response = client.get(
        "/api/v1/profiles/me",
        headers=headers,
    )

    assert response.status_code == 200


@pytest.mark.parametrize("method", ["GET", "PATCH"])
def test_missing_profile(client, headers, session, user, method):
    session.get.side_effect = [user, None]

    response = client.request(
        method,
        "/api/v1/profiles/me",
        headers=headers,
        json={} if method == "PATCH" else None,
    )

    assert response.status_code == 404
    assert response.json() == {"detail": "Profile not found"}


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("first_name", None),
        ("last_name", ""),
        ("semester", 0),
        ("semester", 21),
        ("academic_goals", "a" * 2001),
    ],
)
def test_invalid_profile_update(client, headers, session, field, value):
    response = client.patch(
        "/api/v1/profiles/me",
        headers=headers,
        json={field: value},
    )

    assert response.status_code == 422
    session.commit.assert_not_awaited()


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("role", "admin"),
        ("status", "active"),
        ("email", "another@tum.de"),
        ("id", str(uuid4())),
        ("user_id", str(uuid4())),
        ("suspended_until", None),
    ],
)
def test_privilege_escalation(client, headers, session, field, value):
    response = client.patch(
        "/api/v1/profiles/me",
        headers=headers,
        json={field: value},
    )

    assert response.status_code == 422
    session.commit.assert_not_awaited()


def test_clear_optional_field(client, headers, session):
    response = client.patch(
        "/api/v1/profiles/me",
        headers=headers,
        json={"bio": None},
    )

    assert response.status_code == 200
    assert response.json()["bio"] is None

    session.commit.assert_awaited_once()


def test_update_learning_languages(client, headers):
    languages = [
        {
            "language": "German",
            "proficiency": "C1",
            "goal": "Expand vocabulary",
        }
    ]

    response = client.patch(
        "/api/v1/profiles/me",
        headers=headers,
        json={"learning_languages": languages},
    )

    assert response.status_code == 200
    assert response.json()["learning_languages"] == languages


@pytest.mark.parametrize("method", ["GET", "PATCH"])
@pytest.mark.parametrize(
    ("code", "status_code", "detail"),
    [
        (
            ErrorCode.AUTH_RATE_LIMITED,
            429,
            "Too many authentication requests",
        ),
        (
            ErrorCode.INVALID_AUTH_SERVICE_RESPONSE,
            502,
            "Invalid authentication service response",
        ),
        (
            ErrorCode.AUTH_SERVICE_UNAVAILABLE,
            503,
            "Authentication service unavailable",
        ),
    ],
)
def test_authentication_service_failure(
    client,
    headers,
    mock_auth,
    session,
    method,
    code,
    status_code,
    detail,
):
    mock_auth.side_effect = APIError(code)

    response = client.request(
        method,
        "/api/v1/profiles/me",
        headers=headers,
        json={} if method == "PATCH" else None,
    )

    assert response.status_code == status_code
    assert response.json() == {
        "code": code.value,
        "detail": detail,
    }
    assert "www-authenticate" not in response.headers

    mock_auth.assert_awaited_once_with("test-access-token")
    session.get.assert_not_awaited()
    session.commit.assert_not_awaited()


@pytest.mark.parametrize("method", ["GET", "PATCH"])
def test_authentication_rate_limit_preserves_retry_after(
    client,
    headers,
    mock_auth,
    session,
    method,
):
    mock_auth.side_effect = APIError(
        ErrorCode.AUTH_RATE_LIMITED,
        headers={"Retry-After": "60"},
    )

    response = client.request(
        method,
        "/api/v1/profiles/me",
        headers=headers,
        json={} if method == "PATCH" else None,
    )

    assert response.status_code == 429
    assert response.json() == {
        "code": "AUTH_RATE_LIMITED",
        "detail": "Too many authentication requests",
    }
    assert response.headers["retry-after"] == "60"
    assert "www-authenticate" not in response.headers

    mock_auth.assert_awaited_once_with("test-access-token")
    session.get.assert_not_awaited()
    session.commit.assert_not_awaited()


@pytest.mark.parametrize("scheme", ["bearer", "BEARER", "bEaReR"])
def test_bearer_scheme_is_case_insensitive(
    client,
    mock_auth,
    scheme,
):
    response = client.get(
        "/api/v1/profiles/me",
        headers={"Authorization": f"{scheme} test-access-token"},
    )

    assert response.status_code == 200

    mock_auth.assert_awaited_once_with("test-access-token")


def test_get_incomplete_profile(client, headers, profile):
    profile.degree_program = None

    response = client.get("/api/v1/profiles/me", headers=headers)

    assert response.status_code == 200
    assert response.json()["is_complete"] is False


def test_completed_student_cannot_clear_required_field(
    client, headers, session, profile
):
    response = client.patch(
        "/api/v1/profiles/me",
        headers=headers,
        json={"semester": None, "bio": "Changed"},
    )
    assert response.status_code == 409
    assert response.json() == {
        "code": "REQUIRED_PROFILE_FIELDS_CANNOT_BE_CLEARED",
        "detail": "Required profile fields cannot be cleared",
    }
    assert "www-authenticate" not in response.headers
    assert profile.semester == 5
    assert profile.bio == "Original biography"
    session.commit.assert_not_awaited()


def test_admin_can_clear_required_field(client, headers, user):
    user.role = UserRole.ADMIN
    response = client.patch(
        "/api/v1/profiles/me", headers=headers, json={"semester": None}
    )
    assert response.status_code == 200
    assert response.json()["is_complete"] is False


def test_incomplete_student_can_complete_profile(client, headers, profile):
    profile.semester = None
    response = client.patch(
        "/api/v1/profiles/me", headers=headers, json={"semester": 5}
    )
    assert response.status_code == 200
    assert response.json()["is_complete"] is True


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("first_name", "Updated"),
        ("last_name", "Updated"),
        ("degree_program", "Informatics"),
        ("degree_level", "Master"),
        ("semester", 6),
        ("native_language", "German"),
    ],
)
def test_complete_student_can_edit_required_field(client, headers, field, value):
    response = client.patch(
        "/api/v1/profiles/me",
        headers=headers,
        json={field: value},
    )
    assert response.status_code == 200
    assert response.json()[field] == value
    assert response.json()["is_complete"] is True


# Reuse one profile across reads and patches. Completing the academic fields
# changes the computed flag. A subsequent clear fails and a final read checks
# the semester and completeness were preserved.
def test_onboarding_lifecycle(client, headers, profile, session):
    profile.degree_program = None
    profile.degree_level = None
    profile.semester = None
    profile.native_language = None

    initial = client.get("/api/v1/profiles/me", headers=headers)
    assert initial.status_code == 200
    assert initial.json()["is_complete"] is False

    payload = {
        "degree_program": "Information Systems",
        "degree_level": "Bachelor",
        "semester": 5,
        "native_language": "Turkish",
    }
    completed = client.patch("/api/v1/profiles/me", headers=headers, json=payload)
    assert completed.status_code == 200
    assert completed.json()["is_complete"] is True
    for field, value in payload.items():
        assert completed.json()[field] == value

    rejected = client.patch(
        "/api/v1/profiles/me",
        headers=headers,
        json={"semester": None},
    )
    assert rejected.status_code == 409
    assert rejected.json()["code"] == "REQUIRED_PROFILE_FIELDS_CANNOT_BE_CLEARED"
    final = client.get("/api/v1/profiles/me", headers=headers)
    assert final.status_code == 200
    assert final.json()["is_complete"] is True
    assert final.json()["semester"] == 5
    session.commit.assert_awaited_once()


def test_client_cannot_set_profile_completeness(client, headers, session):
    response = client.patch(
        "/api/v1/profiles/me",
        headers=headers,
        json={"is_complete": True},
    )
    assert response.status_code == 422
    session.commit.assert_not_awaited()
