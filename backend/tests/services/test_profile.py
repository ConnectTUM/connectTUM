"""Check profile service behavior with ORM objects and a session double.

Cover retrieval, missing profiles, partial updates, omission versus clearing,
language lists and the guard against clearing required fields for a complete
student. Lock, commit and refresh assertions inspect session calls without
establishing concurrent update behavior.
"""

import asyncio
from datetime import datetime, timezone
from unittest.mock import MagicMock
from uuid import uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import APIError, ErrorCode
from app.enums.user import UserRole
from app.models.profile import Profile
from app.schemas.profile import ProfileResponse, ProfileUpdate
from app.services import profile as profile_service


@pytest.fixture
def session():
    """Capture async session calls while profile changes stay in memory."""
    return MagicMock(spec=AsyncSession)


@pytest.fixture
def profile():
    now = datetime.now(timezone.utc)

    return Profile(
        id=uuid4(),
        first_name="Test",
        last_name="Student",
        degree_program="Information Systems",
        degree_level="Bachelor",
        semester=5,
        bio="Original biography",
        native_language="Turkish",
        learning_languages=[
            {
                "language": "German",
                "proficiency": "C1",
                "goal": "Expand vocabulary",
            }
        ],
        academic_goals="Graduate successfully",
        created_at=now,
        updated_at=now,
    )


def test_get_existing_profile(session, profile):
    session.get.return_value = profile

    result = asyncio.run(profile_service.get_profile(session, profile.id))

    assert result.id == profile.id
    assert result.first_name == profile.first_name
    assert result.last_name == profile.last_name

    session.get.assert_awaited_once_with(Profile, profile.id)
    session.commit.assert_not_awaited()


def test_get_nonexistent_profile(session):
    session.get.return_value = None
    user_id = uuid4()

    with pytest.raises(HTTPException) as exc:
        asyncio.run(profile_service.get_profile(session, user_id))

    assert exc.value.status_code == 404
    assert exc.value.detail == "Profile not found"

    session.get.assert_awaited_once_with(Profile, user_id)


def test_update_profile(session, profile):
    session.get.return_value = profile

    payload = ProfileUpdate(
        first_name="Updated",
        semester=6,
        bio="Updated biography",
    )

    result = asyncio.run(
        profile_service.update_profile(
            session, profile.id, payload, role=UserRole.STUDENT
        )
    )

    assert isinstance(result, ProfileResponse)
    assert result.first_name == "Updated"
    assert result.semester == 6
    assert result.bio == "Updated biography"

    session.commit.assert_awaited_once()
    session.refresh.assert_awaited_once_with(profile)


def test_partial_update_preserves_other_fields(session, profile):
    session.get.return_value = profile

    original_data = ProfileResponse.model_validate(profile).model_dump()

    payload = ProfileUpdate(bio="New biography")

    result = asyncio.run(
        profile_service.update_profile(
            session, profile.id, payload, role=UserRole.STUDENT
        )
    )

    expected_data = original_data | {"bio": "New biography"}

    assert result.model_dump() == expected_data


def test_empty_profile_update(session, profile):
    session.get.return_value = profile

    original_data = ProfileResponse.model_validate(profile).model_dump()

    result = asyncio.run(
        profile_service.update_profile(
            session, profile.id, ProfileUpdate(), role=UserRole.STUDENT
        )
    )

    assert result.model_dump() == original_data


@pytest.mark.parametrize(
    "field",
    [
        "bio",
        "learning_languages",
        "academic_goals",
    ],
)
def test_clear_optional_field(session, profile, field):
    session.get.return_value = profile

    payload = ProfileUpdate(**{field: None})

    result = asyncio.run(
        profile_service.update_profile(
            session, profile.id, payload, role=UserRole.STUDENT
        )
    )

    assert getattr(result, field) is None
    assert getattr(profile, field) is None

    session.commit.assert_awaited_once()


def test_update_learning_languages(session, profile):
    session.get.return_value = profile

    languages = [
        {
            "language": "German",
            "proficiency": "C1",
            "goal": "Improve speaking",
        },
        {
            "language": "French",
            "proficiency": "A1",
            "goal": "Learn fundamentals",
        },
    ]

    payload = ProfileUpdate(learning_languages=languages)

    result = asyncio.run(
        profile_service.update_profile(
            session, profile.id, payload, role=UserRole.STUDENT
        )
    )

    assert profile.learning_languages == languages
    assert result.model_dump()["learning_languages"] == languages

    session.commit.assert_awaited_once()


def test_clear_learning_languages(session, profile):
    session.get.return_value = profile

    payload = ProfileUpdate(learning_languages=[])

    result = asyncio.run(
        profile_service.update_profile(
            session, profile.id, payload, role=UserRole.STUDENT
        )
    )

    assert profile.learning_languages == []
    assert result.learning_languages == []

    session.commit.assert_awaited_once()


def test_update_nonexistent_profile(session):
    session.get.return_value = None

    with pytest.raises(HTTPException) as exc:
        asyncio.run(
            profile_service.update_profile(
                session,
                uuid4(),
                ProfileUpdate(bio="Updated biography"),
                role=UserRole.STUDENT,
            )
        )

    assert exc.value.status_code == 404
    assert exc.value.detail == "Profile not found"

    session.commit.assert_not_awaited()
    session.refresh.assert_not_awaited()


def test_update_preserves_profile_identity(session, profile):
    session.get.return_value = profile

    original_id = profile.id
    original_created_at = profile.created_at

    result = asyncio.run(
        profile_service.update_profile(
            session,
            profile.id,
            ProfileUpdate(first_name="Updated"),
            role=UserRole.STUDENT,
        )
    )

    assert result.id == original_id
    assert result.created_at == original_created_at


# Cross each completeness field with complete and incomplete students and a
# complete administrator. Rejected clears preserve the original value and skip
# commit. Allowed clears return an incomplete profile.
@pytest.mark.parametrize(
    "field", ["degree_program", "degree_level", "semester", "native_language"]
)
@pytest.mark.parametrize(
    "role, complete",
    [(UserRole.STUDENT, True), (UserRole.STUDENT, False), (UserRole.ADMIN, True)],
)
def test_clear_required_field(session, profile, field, role, complete):
    if not complete:
        profile.degree_program = None
    session.get.return_value = profile
    original = getattr(profile, field)
    payload = ProfileUpdate(**{field: None})

    if role == UserRole.STUDENT and complete:
        with pytest.raises(APIError) as exc:
            asyncio.run(
                profile_service.update_profile(session, profile.id, payload, role=role)
            )
        assert exc.value.status_code == 409
        assert exc.value.code == ErrorCode.REQUIRED_PROFILE_FIELDS_CANNOT_BE_CLEARED
        assert exc.value.detail == "Required profile fields cannot be cleared"
        assert getattr(profile, field) == original
        session.commit.assert_not_awaited()
    else:
        result = asyncio.run(
            profile_service.update_profile(session, profile.id, payload, role=role)
        )
        assert getattr(result, field) is None
        assert not result.is_complete
        session.commit.assert_awaited_once()

    session.get.assert_awaited_once_with(
        Profile,
        profile.id,
        populate_existing=True,
        with_for_update=True,
    )
