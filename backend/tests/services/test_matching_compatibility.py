"""Exercise matching eligibility, group specification and candidate ranking.

In-memory profiles test course and objective gates, interval intersections,
weekly scheduling and meeting compatibility. Ambition and collaboration
influence group compromises and ranking. The cases pin objective overlap
relative to the union, selected collaboration scores, and the update-time
and request-ID tie-breaks. The ranking case with different session lengths
holds ambition fixed. Candidate discovery and proposal persistence are
outside this module.
"""

from datetime import UTC, datetime, time, timedelta
from fractions import Fraction
from uuid import UUID, uuid4

import pytest

from app.services.matching.compatibility import (
    AvailabilityWindow,
    MatchingProfile,
    build_group_spec,
    capacity_intersection,
    choose_meeting,
    choose_session,
    collaboration_score,
    evaluate_pair,
    intersect_windows,
    merge_windows,
    objective_similarity,
    rank_candidates,
    time_to_seconds,
    window,
)

T0 = datetime(2026, 12, 1, tzinfo=UTC)


def profile(**overrides) -> MatchingProfile:
    """Build compatible inputs with fixed timestamps and fresh IDs by default."""
    data = {
        "request_id": uuid4(),
        "user_id": uuid4(),
        "course": "Linear Algebra",
        "course_key": "linearalgebra",
        "study_objectives": frozenset({"exam_preparation"}),
        "academic_ambition": "balanced",
        "collaboration_preference": "peer_collaboration",
        "meeting_formats": frozenset({"online"}),
        "campuses": frozenset(),
        "min_capacity": 2,
        "max_capacity": 5,
        "min_session_duration": 60,
        "max_session_duration": 120,
        "availability": (window(1, time(14), time(17)),),
        "preference_version": 1,
        "created_at": T0,
        "updated_at": T0,
    }
    data.update(overrides)
    for key in ("study_objectives", "meeting_formats", "campuses"):
        data[key] = frozenset(data[key])
    return MatchingProfile(**data)


def hm(hour: int, minute: int = 0, second: int = 0) -> int:
    """Express expected weekly window boundaries as seconds since midnight."""
    return time_to_seconds(time(hour, minute, second))


# Check overlapping, disjoint, touching and identical fixed ranges. A feasible
# pair uses the largest capacity permitted by both.
@pytest.mark.parametrize(
    "a,b,expected",
    [
        ((2, 6), (3, 4), 4),  #  capacity 4
        ((2, 3), (4, 6), None),  # disjoint
        ((2, 5), (5, 8), 5),  # touching
        ((2, 2), (2, 2), 2),
    ],
)
def test_capacity_intersection(a, b, expected):
    first = profile(min_capacity=a[0], max_capacity=a[1])
    second = profile(min_capacity=b[0], max_capacity=b[1])
    assert capacity_intersection(first, second) == expected


def test_merge_overlapping_and_touching():
    merged = merge_windows(
        [
            window(1, time(14), time(15)),  # 1, 14-15
            window(1, time(15), time(16)),  # 1, 15-16
            window(1, time(15, 30), time(17)),  # 1, 15:30-17
            window(1, time(18), time(19)),  # 1, 18-19
            window(2, time(9), time(10)),
        ]
    )  # 2, 9-10
    assert merged == {
        1: [(hm(14), hm(17)), (hm(18), hm(19))],
        2: [(hm(9), hm(10))],
    }


def test_intersection_excludes_zero_length_touching():
    a = [window(1, time(14), time(15))]
    b = [window(1, time(15), time(16))]
    assert intersect_windows(a, b) == []


def test_intersection_multiple_days():
    a = [window(1, time(14), time(17)), window(3, time(8), time(12))]
    b = [window(3, time(10), time(13)), window(1, time(16), time(18))]
    assert intersect_windows(a, b) == [
        AvailabilityWindow(1, hm(16), hm(17)),
        AvailabilityWindow(3, hm(10), hm(12)),
    ]


# A two-hour overlap fits both requested ranges at the first user's maximum.
# The selected session fills that overlap.
def test_design_document_example():
    a = profile(
        availability=(window(1, time(14), time(17)),),
        min_session_duration=60,
        max_session_duration=120,
    )
    b = profile(
        availability=(window(1, time(15), time(18)),),
        min_session_duration=90,
        max_session_duration=180,
    )
    session = choose_session(a, b)
    assert session is not None
    assert (session.weekday, session.start_time, session.end_time) == (
        1,
        time(15),
        time(17),
    )
    assert session.duration_minutes == 120


def test_overlap_shorter_than_common_minimum_is_incompatible():
    a = profile(
        availability=(window(1, time(14), time(16)),),
        min_session_duration=90,
        max_session_duration=120,
    )
    b = profile(
        availability=(window(1, time(15), time(18)),),
        min_session_duration=90,
        max_session_duration=180,
    )
    assert choose_session(a, b) is None  # 60-minute overlap < 90


def test_overlap_exactly_minimum_is_feasible():
    a = profile(availability=(window(1, time(14), time(16)),), min_session_duration=60)
    b = profile(availability=(window(1, time(15), time(18)),), min_session_duration=60)
    session = choose_session(a, b)
    assert session is not None and session.duration_minutes == 60


def test_disjoint_duration_ranges_are_incompatible():
    a = profile(min_session_duration=30, max_session_duration=45)
    b = profile(min_session_duration=60, max_session_duration=90)
    assert choose_session(a, b) is None


def test_longest_feasible_then_earliest_weekday_then_start():
    windows = (
        window(3, time(8), time(10)),  # 120
        window(1, time(8), time(9)),  # 60
        window(2, time(12), time(14)),  # 120 -> wins (earlier weekday than 3)
        window(2, time(16), time(18)),  # 120, later start
    )
    a = profile(availability=windows, max_session_duration=180)
    b = profile(availability=windows, max_session_duration=180)
    session = choose_session(a, b)
    assert (session.weekday, session.start_time, session.duration_minutes) == (
        2,
        time(12),
        120,
    )


def test_duration_capped_by_upper_bound_and_starts_at_overlap_start():
    a = profile(availability=(window(4, time(9), time(17)),), max_session_duration=90)
    b = profile(availability=(window(4, time(10), time(18)),), max_session_duration=240)
    session = choose_session(a, b)
    assert (session.start_time, session.end_time) == (time(10), time(11, 30))


def test_seconds_are_floored_and_never_exceed_availability():
    a = profile(
        availability=(window(1, time(14, 0, 30), time(15, 30, 0)),),
        min_session_duration=60,
        max_session_duration=120,
    )
    b = profile(availability=(window(1, time(14), time(18)),), max_session_duration=120)
    session = choose_session(a, b)
    # overlap 14:00:30-15:30:00 = 89.5 min -> floor 89
    assert session.duration_minutes == 89
    assert session.start_time == time(14, 0, 30)
    assert session.end_time == time(15, 29, 30)


def test_split_availability_merges_before_intersection():
    a = profile(
        availability=(window(5, time(10), time(11)), window(5, time(11), time(12))),
        min_session_duration=120,
        max_session_duration=120,
    )
    b = profile(
        availability=(window(5, time(10), time(12)),),
        min_session_duration=120,
        max_session_duration=120,
    )
    assert choose_session(a, b) is not None


def test_online_needs_no_campus():
    a = profile(meeting_formats={"online"})
    b = profile(meeting_formats={"online"})
    meeting = choose_meeting(a, b)
    assert (meeting.meeting_format, meeting.campus) == ("online", None)


def test_disjoint_campuses_fall_back_to_online():
    a = profile(meeting_formats={"in_person", "online"}, campuses={"garching"})
    b = profile(meeting_formats={"in_person", "online"}, campuses={"munich"})
    meeting = choose_meeting(a, b)
    assert (meeting.meeting_format, meeting.campus) == ("online", None)


def test_disjoint_campuses_without_online_are_incompatible():
    a = profile(meeting_formats={"in_person"}, campuses={"garching"})
    b = profile(meeting_formats={"in_person"}, campuses={"munich"})
    assert choose_meeting(a, b) is None


def test_common_campus_first_canonical_slug():
    a = profile(
        meeting_formats={"in_person"}, campuses={"munich", "garching", "aaa-lab"}
    )
    b = profile(
        meeting_formats={"in_person"}, campuses={"garching", "munich", "aaa-lab"}
    )
    meeting = choose_meeting(a, b)
    assert (meeting.meeting_format, meeting.campus) == ("in_person", "garching")


def test_non_canonical_common_campus_is_used_when_no_canonical():
    a = profile(meeting_formats={"in_person"}, campuses={"freising"})
    b = profile(meeting_formats={"in_person"}, campuses={"freising"})
    assert choose_meeting(a, b).campus == "freising"


def test_hybrid_is_not_either_online_or_in_person():
    a = profile(meeting_formats={"hybrid"}, campuses={"garching"})
    b = profile(meeting_formats={"online"})
    assert choose_meeting(a, b) is None
    c = profile(meeting_formats={"in_person"}, campuses={"garching"})
    assert choose_meeting(a, c) is None


def test_format_tie_break_order():
    a = profile(meeting_formats={"hybrid", "in_person"}, campuses={"garching"})
    b = profile(meeting_formats={"hybrid", "in_person"}, campuses={"garching"})
    assert choose_meeting(a, b).meeting_format == "in_person"


def test_same_user_is_never_matched():
    user = uuid4()
    assert evaluate_pair(profile(user_id=user), profile(user_id=user)) is None


def test_different_course_key_is_incompatible():
    assert evaluate_pair(profile(), profile(course_key="analysis")) is None


def test_objectives_must_intersect():
    a = profile(study_objectives={"exam_preparation"})
    b = profile(study_objectives={"lecture_review"})
    assert evaluate_pair(a, b) is None


# Reverse the same compatible pair to verify a symmetric group specification
# despite different course casing, ambitions, collaboration roles and capacity
# limits.
def test_group_spec_compromise():
    a = profile(
        course="Linear Algebra",
        study_objectives={"exercise_solving", "exam_preparation", "lecture_review"},
        academic_ambition="high_achievement",
        collaboration_preference="seeking_support",
        min_capacity=2,
        max_capacity=6,
        created_at=T0,
    )
    b = profile(
        course="linear algebra",
        study_objectives={"exam_preparation", "exercise_solving"},
        academic_ambition="pass_oriented",
        collaboration_preference="offering_support",
        min_capacity=3,
        max_capacity=4,
        created_at=T0 + timedelta(minutes=1),
    )
    evaluation = evaluate_pair(a, b)
    spec = build_group_spec(a, b, evaluation)
    assert spec.course_name == "Linear Algebra"  # first request by created_at
    assert spec.course_code is None and spec.description is None
    assert [o.value for o in spec.study_objectives] == [
        "exam_preparation",
        "exercise_solving",
    ]
    assert spec.academic_ambition == "balanced"
    assert spec.collaboration_preference == "peer_collaboration"
    assert spec.max_members == 4
    assert build_group_spec(b, a, evaluate_pair(b, a)) == spec  # symmetric


def test_group_spec_keeps_shared_values():
    a = profile(
        academic_ambition="high_achievement",
        collaboration_preference="offering_support",
    )
    b = profile(
        academic_ambition="high_achievement",
        collaboration_preference="offering_support",
    )
    spec = build_group_spec(a, b, evaluate_pair(a, b))
    assert spec.academic_ambition == "high_achievement"
    assert spec.collaboration_preference == "offering_support"


def test_collaboration_matrix_is_symmetric():
    values = ("peer_collaboration", "seeking_support", "offering_support")
    for first in values:
        for second in values:
            assert collaboration_score(first, second) == collaboration_score(
                second, first
            )
    assert collaboration_score("seeking_support", "offering_support") == 2
    assert collaboration_score("seeking_support", "seeking_support") == 0


def test_objective_similarity_is_exact():
    a = profile(
        study_objectives={"exam_preparation", "lecture_review", "exercise_solving"}
    )
    b = profile(study_objectives={"exam_preparation"})
    assert objective_similarity(a, b) == Fraction(1, 3)


def test_ranking_order_and_deterministic_tie_break():
    anchor = profile(
        study_objectives={"exam_preparation", "exercise_solving"},
        academic_ambition="balanced",
        collaboration_preference="seeking_support",
    )
    best_objectives = profile(study_objectives={"exam_preparation", "exercise_solving"})
    worse_objectives = profile(
        study_objectives={"exam_preparation"},
        collaboration_preference="offering_support",
    )
    ranked = rank_candidates(anchor, [worse_objectives, best_objectives])
    assert [r.candidate for r in ranked] == [best_objectives, worse_objectives]

    # Hold the scoring inputs fixed to isolate update time and then UUID as the
    # two tie-breaks.
    older = profile(updated_at=T0 - timedelta(hours=1))
    newer = profile(updated_at=T0)
    small = profile(request_id=UUID(int=1))
    large = profile(request_id=UUID(int=2))
    plain_anchor = profile()
    assert rank_candidates(plain_anchor, [newer, older])[0].candidate == older
    assert rank_candidates(plain_anchor, [large, small])[0].candidate == small


# All profiles retain the same ambition. Complementary collaboration roles
# outrank a longer session when the other criteria are equal.
def test_ambition_and_collaboration_rank_before_duration():
    anchor = profile(
        collaboration_preference="seeking_support",
        max_session_duration=240,
        availability=(window(1, time(8), time(18)),),
    )
    complementary_short = profile(
        collaboration_preference="offering_support",
        availability=(window(1, time(8), time(9)),),
    )
    similar_long = profile(
        collaboration_preference="seeking_support",
        max_session_duration=240,
        availability=(window(1, time(8), time(12)),),
    )
    ranked = rank_candidates(anchor, [similar_long, complementary_short])
    assert ranked[0].candidate == complementary_short


def test_suppressed_candidates_are_excluded():
    anchor = profile()
    other = profile()
    assert rank_candidates(anchor, [other], {other.request_id}) == []
