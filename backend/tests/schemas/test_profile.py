"""Check profile patch field validation and nested language entries.

The cases cover partial and empty input, trimming, field lengths, semester
bounds, explicit clears and rejection of server-owned fields. These schemas
do not decide whether a completed student can clear a required field.
"""

import pytest
from pydantic import ValidationError

from app.schemas.profile import LearningLanguage, ProfileUpdate


def test_empty_profile_update():
    profile = ProfileUpdate()

    assert profile.model_dump(exclude_unset=True) == {}


def test_partial_profile_update():
    profile = ProfileUpdate(bio="Updated biography")

    assert profile.model_dump(exclude_unset=True) == {"bio": "Updated biography"}


def test_complete_profile_update():
    data = {
        "first_name": "Test",
        "last_name": "Student",
        "degree_program": "Information Systems",
        "degree_level": "Bachelor",
        "semester": 5,
        "bio": "Test biography",
        "native_language": "Turkish",
        "learning_languages": [
            {
                "language": "German",
                "proficiency": "C1",
                "goal": "Expand vocabulary",
            }
        ],
        "academic_goals": "Graduate successfully",
    }

    profile = ProfileUpdate(**data)

    assert profile.model_dump(exclude_unset=True) == data


def test_profile_strips_whitespace():
    profile = ProfileUpdate(
        first_name="  Test  ",
        last_name="  Student  ",
        bio="  Biography  ",
    )

    assert profile.first_name == "Test"
    assert profile.last_name == "Student"
    assert profile.bio == "Biography"


# Apply the same null, blank and maximum-length checks to both names.
@pytest.mark.parametrize("field", ["first_name", "last_name"])
@pytest.mark.parametrize("value", [None, "", "   ", "a" * 101])
def test_invalid_profile_name(field, value):
    with pytest.raises(ValidationError):
        ProfileUpdate(**{field: value})


@pytest.mark.parametrize("semester", [1, 5, 20])
def test_valid_semester(semester):
    profile = ProfileUpdate(semester=semester)

    assert profile.semester == semester


@pytest.mark.parametrize("semester", [-1, 0, 21, 100])
def test_invalid_semester(semester):
    with pytest.raises(ValidationError):
        ProfileUpdate(semester=semester)


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("degree_program", "a" * 151),
        ("degree_level", "a" * 31),
        ("native_language", "a" * 51),
        ("academic_goals", "a" * 2001),
    ],
)
def test_profile_field_length(field, value):
    with pytest.raises(ValidationError):
        ProfileUpdate(**{field: value})


# Explicit null is retained as a supplied patch value, which lets the service
# distinguish clearing from omission.
@pytest.mark.parametrize(
    "field",
    [
        "degree_program",
        "degree_level",
        "semester",
        "bio",
        "native_language",
        "learning_languages",
        "academic_goals",
    ],
)
def test_clear_optional_profile_field(field):
    profile = ProfileUpdate(**{field: None})

    assert profile.model_dump(exclude_unset=True) == {field: None}


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("role", "admin"),
        ("status", "active"),
        ("email", "another@tum.de"),
        ("id", "another-user"),
        ("user_id", "another-user"),
        ("suspended_until", None),
        ("created_at", "2026-01-01T00:00:00Z"),
        ("updated_at", "2026-01-01T00:00:00Z"),
    ],
)
def test_reject_unauthorized_profile_fields(field, value):
    with pytest.raises(ValidationError):
        ProfileUpdate(**{field: value})


@pytest.fixture
def learning_language_data():
    return {
        "language": "German",
        "proficiency": "C1",
        "goal": "Expand vocabulary",
    }


def test_valid_learning_language(learning_language_data):
    language = LearningLanguage(**learning_language_data)

    assert language.model_dump() == learning_language_data


@pytest.mark.parametrize(
    "field",
    ["language", "proficiency", "goal"],
)
def test_missing_learning_language_field(learning_language_data, field):
    del learning_language_data[field]

    with pytest.raises(ValidationError):
        LearningLanguage(**learning_language_data)


@pytest.mark.parametrize(
    "field",
    ["language", "proficiency", "goal"],
)
@pytest.mark.parametrize("value", ["", "   "])
def test_empty_learning_language_field(learning_language_data, field, value):
    learning_language_data[field] = value

    with pytest.raises(ValidationError):
        LearningLanguage(**learning_language_data)


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("language", "a" * 51),
        ("proficiency", "a" * 21),
    ],
)
def test_learning_language_field_length(learning_language_data, field, value):
    learning_language_data[field] = value

    with pytest.raises(ValidationError):
        LearningLanguage(**learning_language_data)


def test_learning_language_rejects_extra_fields(
    learning_language_data,
):
    learning_language_data["unexpected"] = "value"

    with pytest.raises(ValidationError):
        LearningLanguage(**learning_language_data)


def test_invalid_nested_learning_language():
    with pytest.raises(ValidationError):
        ProfileUpdate(
            learning_languages=[
                {
                    "language": "German",
                    "proficiency": "C1",
                }
            ]
        )


# Preserve an explicit empty list in the patch so the service can clear
# the stored languages.
def test_clear_learning_languages():
    profile = ProfileUpdate(learning_languages=[])

    assert profile.model_dump(exclude_unset=True) == {"learning_languages": []}


@pytest.mark.parametrize("field", ["degree_program", "degree_level", "native_language"])
@pytest.mark.parametrize("value", ["", "   "])
def test_reject_blank_required_academic_field(field, value):
    with pytest.raises(ValidationError):
        ProfileUpdate(**{field: value})
