"""Check matching, notification and membership route contracts.

The real auth and onboarding dependencies resolve synthetic records. Service
doubles verify caller identity, HTTP error shapes and pagination forwarding.
The wake assertion observes a route call, without waiting for a worker scan
or verifying that a proposal or notification was persisted.
"""

from datetime import UTC, datetime
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import auth as core_auth
from app.core.matching_errors import (
    MatchingConflictError,
    MatchingErrorCode,
    ProposalNotFoundError,
)
from app.db.session import get_db
from app.enums.user import UserRole, UserStatus
from app.main import app
from app.models.profile import Profile
from app.models.user import User
from app.schemas.matching import MatchingStateResponse
from app.schemas.notification import NotificationPage
from app.schemas.supabase_auth import SupabaseUser
from app.services import group as group_service
from app.services import notification as notification_service
from app.services.matching import lifecycle

HEADERS = {"Authorization": "Bearer test-access-token"}

PREFERENCES = {
    "course": "Linear Algebra",
    "study_objectives": ["exam_preparation", "exercise_solving"],
    "academic_ambition": "balanced",
    "collaboration_preference": "peer_collaboration",
    "min_capacity": 2,
    "max_capacity": 5,
    "min_session_duration": 60,
    "max_session_duration": 120,
    "availability": [
        {"weekday": 1, "available_from": "14:00", "available_until": "17:00"}
    ],
    "meeting_formats": ["in_person", "online"],
    "campuses": ["garching"],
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
def session(user):
    """Resolve the local account and complete profile from fixture records."""
    profile = Profile(
        id=user.id,
        first_name="Test",
        last_name="Student",
        degree_program="Information Systems",
        degree_level="Bachelor",
        semester=5,
        native_language="German",
    )
    records = {(User, user.id): user, (Profile, user.id): profile}
    session = MagicMock(spec=AsyncSession)

    async def get_record(model, identifier, **kwargs):
        return records.get((model, identifier))

    session.get.side_effect = get_record
    return session


@pytest.fixture
def client(session, user, monkeypatch):
    """Run the main app with patched identity lookup for one test.

    Remove the request session override after lifespan exits.
    """
    monkeypatch.setattr(
        core_auth,
        "get_current_auth_user",
        AsyncMock(
            return_value=SupabaseUser(
                id=user.id, email=user.email, email_confirmed_at=datetime.now(UTC)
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


def test_requires_authentication(client):
    assert client.get("/api/v1/matching/me").status_code == 401


def test_state_uses_principal_identity(client, user, monkeypatch):
    fake = AsyncMock(return_value=MatchingStateResponse(status="inactive"))
    monkeypatch.setattr(lifecycle, "get_matching_state", fake)
    response = client.get("/api/v1/matching/me", headers=HEADERS)
    assert response.status_code == 200, response.text
    assert response.json() == {
        "status": "inactive",
        "request_id": None,
        "preferences": None,
        "proposal_id": None,
        "updated_at": None,
    }
    assert fake.await_args.args[1] == user.id


def test_put_rejects_client_supplied_status(client):
    response = client.put(
        "/api/v1/matching/me",
        json=PREFERENCES | {"status": "completed"},
        headers=HEADERS,
    )
    assert response.status_code == 422


# Use a separate wake spy at the route's lookup site. Its call proves that
# upsert signals the route hook, without observing the worker loop.
def test_put_calls_service_and_wakes_worker(client, user, monkeypatch):
    from app.api.routes import matching as matching_routes

    fake = AsyncMock(return_value=MatchingStateResponse(status="searching"))
    wake = MagicMock()
    monkeypatch.setattr(lifecycle, "upsert_matching_request", fake)
    monkeypatch.setattr(matching_routes, "wake_matching_worker", wake)
    response = client.put("/api/v1/matching/me", json=PREFERENCES, headers=HEADERS)
    assert response.status_code == 200, response.text
    assert fake.await_args.args[1] == user.id
    wake.assert_called_once()


def test_conflict_shape(client, monkeypatch):
    monkeypatch.setattr(
        lifecycle,
        "decide_proposal",
        AsyncMock(
            side_effect=MatchingConflictError(MatchingErrorCode.PROPOSAL_EXPIRED)
        ),
    )
    response = client.post(
        f"/api/v1/matching/proposals/{uuid4()}/accept", headers=HEADERS
    )
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "proposal_expired"
    assert response.json()["detail"]["message"]


def test_unknown_proposal_is_404(client, monkeypatch):
    monkeypatch.setattr(
        lifecycle, "get_proposal", AsyncMock(side_effect=ProposalNotFoundError())
    )
    response = client.get(f"/api/v1/matching/proposals/{uuid4()}", headers=HEADERS)
    assert response.status_code == 404


def test_notifications_pagination_bounds(client, monkeypatch):
    fake = AsyncMock(return_value=NotificationPage(items=[], unread_count=0))
    monkeypatch.setattr(notification_service, "list_notifications", fake)
    assert (
        client.get("/api/v1/notifications?limit=101", headers=HEADERS).status_code
        == 422
    )
    response = client.get("/api/v1/notifications?limit=5&offset=10", headers=HEADERS)
    assert response.status_code == 200
    assert fake.await_args.kwargs == {"limit": 5, "offset": 10}


def test_mark_unread_is_rejected(client):
    response = client.patch(
        f"/api/v1/notifications/{uuid4()}", json={"read": False}, headers=HEADERS
    )
    assert response.status_code == 422


# The literal /me must reach membership listing before the UUID route can
# interpret it as a group identifier.
def test_my_groups_route_is_matched_before_group_id(client, user, monkeypatch):
    fake = AsyncMock(return_value=[])
    monkeypatch.setattr(group_service, "get_my_groups", fake)
    response = client.get("/api/v1/groups/me", headers=HEADERS)
    assert response.status_code == 200, response.text
    assert fake.await_args.args[1] == user.id
    assert fake.await_args.kwargs == {}
