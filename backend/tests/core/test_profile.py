"""Check the computed completeness predicate and its schema representation.

Required names, academic fields, native language and semester bounds
determine completeness in the tested cases. Optional fields can be absent,
and profile input cannot supply the computed flag. The objects are in memory.
"""

from datetime import datetime, timezone
from uuid import uuid4

import pytest
from pydantic import ValidationError

from app.core.profile import is_profile_complete
from app.models.profile import Profile
from app.schemas.profile import ProfileResponse, ProfileUpdate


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
        native_language="Turkish",
        created_at=now,
        updated_at=now,
    )


def test_complete_profile_without_optional_fields(profile):
    assert is_profile_complete(profile)
    response = ProfileResponse.model_validate(profile)
    assert response.is_complete is True
    assert response.model_dump()["is_complete"] is True


@pytest.mark.parametrize(
    "field",
    ["first_name", "last_name", "degree_program", "degree_level", "native_language"],
)
@pytest.mark.parametrize("value", ["", "   "])
def test_blank_required_field(profile, field, value):
    setattr(profile, field, value)
    assert not is_profile_complete(profile)
    assert ProfileResponse.model_validate(profile).is_complete is False


@pytest.mark.parametrize("field", ["degree_program", "degree_level", "native_language"])
def test_missing_required_field(profile, field):
    setattr(profile, field, None)
    assert not is_profile_complete(profile)
    assert ProfileResponse.model_validate(profile).is_complete is False


@pytest.mark.parametrize("semester", [None, 0, -1, 21])
def test_invalid_semester(profile, semester):
    profile.semester = semester
    assert not is_profile_complete(profile)
    assert ProfileResponse.model_validate(profile).is_complete is False


@pytest.mark.parametrize("semester", [1, 20])
def test_semester_boundaries(profile, semester):
    profile.semester = semester
    assert is_profile_complete(profile)
    assert ProfileResponse.model_validate(profile).is_complete is True


def test_completeness_cannot_be_set_by_client():
    with pytest.raises(ValidationError):
        ProfileUpdate(is_complete=True)
