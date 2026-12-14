"""Check shared study preferences and matching interval constraints.

Exercise objective enums and uniqueness, strict integer limits, and inclusive
capacity and duration ranges. Equal endpoints represent a single admissible
value. Database storage bounds are outside these schema tests.
"""

import pytest
from pydantic import ValidationError

from app.schemas.study import MatchingLimits, StudyPreferences


def test_study_preferences():
    preferences = StudyPreferences(
        study_objectives=["exam_preparation", "exercise_solving"],
        academic_ambition="balanced",
        collaboration_preference="peer_collaboration",
    )
    assert len(preferences.study_objectives) == 2


@pytest.mark.parametrize("objectives", [[], ["unknown"], ["lecture_review"] * 2])
def test_invalid_objectives(objectives):
    with pytest.raises(ValidationError):
        StudyPreferences(
            study_objectives=objectives,
            academic_ambition="balanced",
            collaboration_preference="peer_collaboration",
        )


def test_matching_limits_allow_exact_values():
    limits = MatchingLimits(
        min_capacity=2,
        max_capacity=2,
        min_session_duration=90,
        max_session_duration=90,
    )
    assert limits.max_capacity == 2


# Test minimum and maximum bounds, inverted intervals, and strict integer
# fields that reject booleans and numeric strings.
@pytest.mark.parametrize(
    "changes",
    [
        {"min_capacity": 1},
        {"min_capacity": 5},
        {"min_session_duration": 0},
        {"min_session_duration": 121},
        {"max_session_duration": 1441},
        {"max_capacity": True},
        {"max_capacity": "4"},
    ],
)
def test_invalid_matching_limits(changes):
    values = dict(
        min_capacity=2,
        max_capacity=4,
        min_session_duration=60,
        max_session_duration=120,
    )
    with pytest.raises(ValidationError):
        MatchingLimits(**(values | changes))
