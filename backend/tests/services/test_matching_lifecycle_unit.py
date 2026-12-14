"""Check normalized preference equality and matching display names.

Schema inputs and unpersisted ORM records test the snapshots used to detect
changes. These cases protect the inputs to no-op and version decisions.
The actual transitions and commits are exercised in the PostgreSQL module.
"""

from datetime import time
from uuid import uuid4

import pytest
from fastapi.exceptions import RequestValidationError

from app.models.matching import MatchingAvailabilitySlot, MatchingRequest
from app.schemas.matching import MatchingRequestUpsert
from app.services.matching.lifecycle import normalize_preferences, stored_snapshot
from app.services.matching.views import format_display_name


def payload(**changes) -> MatchingRequestUpsert:
    """Build valid input with ordering and casing variations."""
    data = {
        "course": "Linear Algebra",
        "study_objectives": ["exercise_solving", "exam_preparation"],
        "academic_ambition": "balanced",
        "collaboration_preference": "peer_collaboration",
        "min_capacity": 2,
        "max_capacity": 5,
        "min_session_duration": 60,
        "max_session_duration": 120,
        "availability": [
            {"weekday": 3, "available_from": "09:00", "available_until": "11:00"},
            {"weekday": 1, "available_from": "14:00", "available_until": "17:00"},
        ],
        "meeting_formats": ["online", "in_person"],
        "campuses": ["Munich", " Garching "],
    }
    data.update(changes)
    return MatchingRequestUpsert(**data)


def stored(prefs) -> tuple[MatchingRequest, list[MatchingAvailabilitySlot]]:
    """Construct unsaved ORM records shaped like stored preferences."""
    request_id = uuid4()
    request = MatchingRequest(
        id=request_id,
        user_id=uuid4(),
        status="searching",
        course=prefs.course,
        course_key="linearalgebra",
        study_objectives=sorted(prefs.study_objectives),
        academic_ambition=prefs.academic_ambition,
        collaboration_preference=prefs.collaboration_preference,
        meeting_formats=sorted(prefs.meeting_formats),
        campuses=list(prefs.campuses),
        min_capacity=prefs.min_capacity,
        max_capacity=prefs.max_capacity,
        min_session_duration=prefs.min_session_duration,
        max_session_duration=prefs.max_session_duration,
        preference_version=1,
    )
    slots = [
        MatchingAvailabilitySlot(
            request_id=request_id, weekday=w, available_from=s, available_until=e
        )
        for w, s, e in sorted(prefs.availability)
    ]
    return request, slots


def test_campuses_are_normalized_and_sorted():
    assert normalize_preferences(payload()).campuses == ("garching", "munich")


# Compare two normalized submissions with the stored snapshot. Equality is the
# input to the lifecycle no-op branch. The test makes no lifecycle call.
def test_unchanged_preferences_in_different_order_are_a_no_op():
    first = normalize_preferences(payload())
    reordered = normalize_preferences(
        payload(
            study_objectives=["exam_preparation", "exercise_solving"],
            meeting_formats=["in_person", "online"],
            campuses=["garching", "MUNICH"],
            availability=list(reversed(payload().model_dump()["availability"])),
        )
    )
    assert first == reordered
    request, slots = stored(first)
    assert stored_snapshot(request, slots) == reordered


# Vary course, ambition, capacity, schedule or campuses independently to verify
# each contributes to snapshot equality.
@pytest.mark.parametrize(
    "changes",
    [
        {"course": "Analysis"},
        {"academic_ambition": "high_achievement"},
        {"max_capacity": 6},
        {
            "availability": [
                {"weekday": 1, "available_from": "14:00", "available_until": "18:00"}
            ]
        },
        {"campuses": ["garching"]},
    ],
)
def test_changes_are_detected(changes):
    request, slots = stored(normalize_preferences(payload()))
    assert stored_snapshot(request, slots) != normalize_preferences(payload(**changes))


# Pass the request schema first, then check rejection of normalized campus
# duplicates, a reserved label and capacity outside the PostgreSQL integer
# range.
@pytest.mark.parametrize(
    "changes",
    [
        {"campuses": ["Garching", "garching "]},
        {"campuses": ["other"]},
        {"max_capacity": 2_147_483_648},
    ],
)
def test_service_level_validation(changes):
    with pytest.raises(RequestValidationError):
        normalize_preferences(payload(**changes))


def test_slot_times_round_trip():
    prefs = normalize_preferences(payload())
    assert (1, time(14), time(17)) in prefs.availability


@pytest.mark.parametrize(
    "first,last,expected",
    [
        ("Anna", "Müller", "Anna M."),
        ("Anna", "", "Anna"),
        ("", "", "ConnectTUM student"),
        (None, None, "ConnectTUM student"),
    ],
)
def test_display_name(first, last, expected):
    assert format_display_name(first, last) == expected
