"""Check preference input and initial matching-state schema contracts.

Coverage includes course trimming, weekly slot serialization, physical
meeting campus requirements and rejection of caller-supplied lifecycle
status. Canonical campus normalization and stored versions are service rules.
"""

import pytest
from pydantic import ValidationError

from app.schemas.matching import MatchingRequestUpsert, MatchingStateResponse


def payload():
    """Return a fresh online request as the baseline for each case."""
    return {
        "course": " Linear Algebra ",
        "study_objectives": ["exam_preparation"],
        "academic_ambition": "balanced",
        "collaboration_preference": "peer_collaboration",
        "min_capacity": 2,
        "max_capacity": 5,
        "min_session_duration": 60,
        "max_session_duration": 120,
        "availability": [
            {"weekday": 1, "available_from": "14:00", "available_until": "17:00"}
        ],
        "meeting_formats": ["online"],
    }


def test_valid_matching_request():
    request = MatchingRequestUpsert(**payload())
    assert request.course == "Linear Algebra"
    assert request.campuses == []
    assert request.model_dump(mode="json")["availability"][0]["weekday"] == 1


def test_physical_matching_request():
    request = MatchingRequestUpsert(
        **(
            payload()
            | {"meeting_formats": ["online", "in_person"], "campuses": ["garching"]}
        )
    )
    assert request.campuses == ["garching"]


# Group blank and duplicate preferences, inverted ranges, invalid weekly slots,
# format/campus conflicts and server-owned fields.
@pytest.mark.parametrize(
    "changes",
    [
        {"course": " "},
        {"study_objectives": []},
        {"study_objectives": ["exam_preparation", "exam_preparation"]},
        {"min_capacity": 6},
        {"max_session_duration": 30},
        {"availability": []},
        {"availability": payload()["availability"] * 2},
        {
            "availability": [
                {"weekday": 8, "available_from": "14:00", "available_until": "17:00"}
            ]
        },
        {
            "availability": [
                {"weekday": 1, "available_from": "14:00Z", "available_until": "17:00"}
            ]
        },
        {
            "availability": [
                {"weekday": 1, "available_from": "17:00", "available_until": "14:00"}
            ]
        },
        {"meeting_formats": []},
        {"meeting_formats": ["online", "online"]},
        {"meeting_formats": ["hybrid"]},
        {"campuses": ["garching"]},
        {"meeting_formats": ["in_person"], "campuses": ["garching", "garching"]},
        {"status": "searching"},
    ],
)
def test_invalid_matching_request(changes):
    with pytest.raises(ValidationError):
        MatchingRequestUpsert(**(payload() | changes))


def test_initial_state():
    state = MatchingStateResponse(status="inactive")
    assert state.request_id is None
    assert state.preferences is None
    assert state.proposal_id is None
