"""Pin the current study group preference and local schedule contract.

The legacy academic_goal field is rejected. Tests cover mandatory objectives,
ambition and collaboration, mutually consistent meeting format and campus,
and rejection of timezone offsets in weekly times. These are schema checks.
"""

import pytest
from pydantic import ValidationError

from app.schemas.group import StudyGroupCreate

BASE = {
    "type": "study",
    "course_name": "Linear Algebra",
    "max_members": 4,
    "weekday": 1,
    "start_time": "14:00",
    "end_time": "16:00",
}
PREFERENCES = {
    "study_objectives": ["exam_preparation"],
    "academic_ambition": "balanced",
    "collaboration_preference": "peer_collaboration",
    "meeting_format": "in_person",
    "campus": "garching",
}


def test_legacy_creation_rejected():
    with pytest.raises(ValidationError):
        StudyGroupCreate(**BASE, **PREFERENCES, academic_goal="pass")


def test_redesigned_creation():
    group = StudyGroupCreate(**BASE, **PREFERENCES)
    assert group.study_objectives == ["exam_preparation"]


# Vary required values, objective cardinality and uniqueness, and both
# directions of the format/campus dependency.
@pytest.mark.parametrize(
    "changes",
    [
        {"study_objectives": []},
        {"study_objectives": ["exam_preparation", "exam_preparation"]},
        {"academic_ambition": None},
        {"collaboration_preference": None},
        {"meeting_format": None},
        {"campus": None},
        {"meeting_format": "online"},
    ],
)
def test_invalid_preferences(changes):
    with pytest.raises(ValidationError):
        StudyGroupCreate(**BASE, **(PREFERENCES | changes))


def test_online_creation():
    group = StudyGroupCreate(
        **BASE, **(PREFERENCES | {"meeting_format": "online", "campus": None})
    )
    assert group.campus is None


def test_missing_preferences():
    with pytest.raises(ValidationError):
        StudyGroupCreate(**BASE)


def test_offset_times_rejected():
    with pytest.raises(ValidationError):
        StudyGroupCreate(
            **(BASE | {"start_time": "14:00Z", "end_time": "16:00Z"}), **PREFERENCES
        )
