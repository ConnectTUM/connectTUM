"""Exercise the profile gate through a minimal protected FastAPI route.

Overrides supply the authenticated user and profile lookup. Tests distinguish
missing and incomplete student profiles, administrator bypass, upstream
authentication failures and an unavailable profile store. Bearer parsing
and database reads are outside this fixture's boundary.
"""

from typing import Annotated
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError

from app.core.auth import get_current_user
from app.core.errors import APIError, ErrorCode
from app.core.exceptions import register_exception_handlers
from app.core.onboarding import require_complete_profile
from app.db.session import get_db
from app.enums.user import UserRole
from app.models.profile import Profile
from app.models.user import User


@pytest.fixture
def user():
    return User(id=uuid4(), email="student@tum.de", role=UserRole.STUDENT)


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
def session(profile):
    session = AsyncMock()
    session.get.return_value = profile
    return session


@pytest.fixture
def authentication(user):
    return AsyncMock(return_value=user)


@pytest.fixture
def client(session, authentication):
    """Build a fresh app per test around the production profile gate.

    The auth and session overrides stay on this app. Client exit closes
    its context without touching the main app's dependency overrides.
    """
    app = FastAPI()
    register_exception_handlers(app)

    async def override_auth():
        return await authentication()

    async def override_db():
        yield session

    @app.get("/protected")
    async def protected(
        current_user: Annotated[User, Depends(require_complete_profile)],
    ):
        return {"id": str(current_user.id)}

    app.dependency_overrides[get_current_user] = override_auth
    app.dependency_overrides[get_db] = override_db
    with TestClient(app) as client:
        yield client


def test_complete_student(client, user, session):
    response = client.get("/protected")
    assert response.status_code == 200
    assert response.json() == {"id": str(user.id)}
    session.get.assert_awaited_once_with(Profile, user.id)


@pytest.mark.parametrize("missing", [True, False])
def test_incomplete_student(client, profile, session, missing):
    if missing:
        session.get.return_value = None
    else:
        profile.semester = None

    response = client.get("/protected")
    assert response.status_code == 403
    assert response.json() == {
        "code": "PROFILE_COMPLETION_REQUIRED",
        "detail": "Complete your profile before continuing",
    }


def test_admin_exempt(client, user, session):
    user.role = UserRole.ADMIN
    session.get.return_value = None
    response = client.get("/protected")
    assert response.status_code == 200
    session.get.assert_not_awaited()


# Authentication failure must short-circuit before the profile lookup.
@pytest.mark.parametrize(
    "code",
    [
        ErrorCode.INVALID_ACCESS_TOKEN,
        ErrorCode.ACCOUNT_VERIFICATION_REQUIRED,
        ErrorCode.ACCOUNT_BANNED,
        ErrorCode.ACCOUNT_SUSPENDED,
    ],
)
def test_authentication_failure(client, authentication, session, code):
    authentication.side_effect = APIError(code)
    response = client.get("/protected")
    assert response.status_code == APIError(code).status_code
    assert response.json()["code"] == code.value
    session.get.assert_not_awaited()


def test_database_unavailable(client, session):
    session.get.side_effect = OperationalError(None, None, Exception("unavailable"))
    response = client.get("/protected")
    assert response.status_code == 503
    assert response.json()["code"] == "DATABASE_UNAVAILABLE"
