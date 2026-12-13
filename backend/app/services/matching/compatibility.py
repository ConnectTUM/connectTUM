from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import datetime, time
from fractions import Fraction
from uuid import UUID

from pydantic import ValidationError

from app.enums.group import GroupType
from app.enums.study import AcademicAmbition, CollaborationPreference, MeetingFormat
from app.schemas.group import StudyGroupCreate
from app.services.matching.campus import CANONICAL_CAMPUSES

SECONDS_PER_MINUTE = 60

FORMAT_PREFERENCE: tuple[MeetingFormat, ...] = (
    MeetingFormat.ONLINE,
    MeetingFormat.IN_PERSON,
    MeetingFormat.HYBRID,
)

PHYSICAL_FORMATS = frozenset({MeetingFormat.IN_PERSON, MeetingFormat.HYBRID})

AMBITION_ORDINAL: dict[str, int] = {
    AcademicAmbition.PASS_ORIENTED: 0,
    AcademicAmbition.BALANCED: 1,
    AcademicAmbition.HIGH_ACHIEVEMENT: 2,
}

_PEER = CollaborationPreference.PEER_COLLABORATION
_SEEK = CollaborationPreference.SEEKING_SUPPORT
_OFFER = CollaborationPreference.OFFERING_SUPPORT

_COLLABORATION_MATRIX: dict[tuple[str, str], int] = {
    (_PEER, _PEER): 2,
    (_PEER, _SEEK): 1,
    (_PEER, _OFFER): 1,
    (_SEEK, _SEEK): 0,
    (_SEEK, _OFFER): 2,
    (_OFFER, _OFFER): 1,
}


@dataclass(frozen=True, slots=True)
class AvailabilityWindow:
    """One weekly interval in Europe/Berlin wall time, seconds since midnight."""

    weekday: int
    start: int
    end: int


@dataclass(frozen=True, slots=True)
class MatchingProfile:
    """Immutable snapshot of a matching request used for evaluation."""

    request_id: UUID
    user_id: UUID
    course: str
    course_key: str
    study_objectives: frozenset[str]
    academic_ambition: str
    collaboration_preference: str
    meeting_formats: frozenset[str]
    campuses: frozenset[str]
    min_capacity: int
    max_capacity: int
    min_session_duration: int
    max_session_duration: int
    availability: tuple[AvailabilityWindow, ...]
    preference_version: int
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True, slots=True)
class SessionChoice:
    weekday: int
    start: int  # seconds since midnight
    duration_minutes: int

    @property
    def end(self) -> int:
        return self.start + self.duration_minutes * SECONDS_PER_MINUTE

    @property
    def start_time(self) -> time:
        return seconds_to_time(self.start)

    @property
    def end_time(self) -> time:
        return seconds_to_time(self.end)


@dataclass(frozen=True, slots=True)
class MeetingChoice:
    meeting_format: MeetingFormat
    campus: str | None


@dataclass(frozen=True, slots=True)
class PairEvaluation:
    capacity: int
    session: SessionChoice
    meeting: MeetingChoice
    objectives: tuple[str, ...]


@dataclass(frozen=True, slots=True)
class RankedCandidate:
    candidate: MatchingProfile
    evaluation: PairEvaluation
    spec: StudyGroupCreate


def time_to_seconds(value: time) -> int:
    """Whole seconds since midnight"""
    return value.hour * 3600 + value.minute * 60 + value.second


def seconds_to_time(value: int) -> time:
    if not 0 <= value < 24 * 3600:
        raise ValueError("time outside a single day")
    return time(value // 3600, (value % 3600) // 60, value % 60)


def window(weekday: int, start: time, end: time) -> AvailabilityWindow:
    return AvailabilityWindow(
        int(weekday), time_to_seconds(start), time_to_seconds(end)
    )


"returns a dict mapping weekday to a list of merged intervals (start, end) in seconds since midnight."


def merge_windows(
    windows: Iterable[AvailabilityWindow],
) -> dict[int, list[tuple[int, int]]]:
    merged: dict[int, list[tuple[int, int]]] = {}
    for item in sorted(windows, key=lambda w: (w.weekday, w.start, w.end)):
        day = merged.setdefault(item.weekday, [])
        if day and item.start <= day[-1][1]:
            day[-1] = (day[-1][0], max(day[-1][1], item.end))
        else:
            day.append((item.start, item.end))
    return merged


"Returns the intersection of two sets of availability windows."


def intersect_windows(
    first: Iterable[AvailabilityWindow], second: Iterable[AvailabilityWindow]
) -> list[AvailabilityWindow]:
    a, b = merge_windows(first), merge_windows(second)
    result: list[AvailabilityWindow] = []
    for day in sorted(a.keys() & b.keys()):
        xs, ys = a[day], b[day]
        i = j = 0
        while i < len(xs) and j < len(ys):
            start = max(xs[i][0], ys[j][0])
            end = min(xs[i][1], ys[j][1])
            if start < end:
                result.append(AvailabilityWindow(day, start, end))
            if xs[i][1] < ys[j][1]:
                i += 1
            else:
                j += 1
    return result


def capacity_intersection(a: MatchingProfile, b: MatchingProfile) -> int | None:
    """Largest mutually acceptable capacity, or None if the ranges are disjoint."""
    upper = min(a.max_capacity, b.max_capacity)
    lower = max(a.min_capacity, b.min_capacity)
    return upper if upper >= lower else None


def duration_bounds(a: MatchingProfile, b: MatchingProfile) -> tuple[int, int] | None:
    lower = max(a.min_session_duration, b.min_session_duration)
    upper = min(a.max_session_duration, b.max_session_duration)
    return (lower, upper) if lower <= upper else None


"""Longest duration, then earliest weekday, then earliest start.
    For each overlap: length = floor(minutes), feasible = min(upper, length), require feasible >= lower. The session starts at the overlap start and
    never extends beyond the overlap (no rounding outside availability, no cross-midnight slots).
"""


def choose_session(a: MatchingProfile, b: MatchingProfile) -> SessionChoice | None:

    bounds = duration_bounds(a, b)
    if bounds is None:
        return None
    lower, upper = bounds
    best: SessionChoice | None = None
    for overlap in intersect_windows(a.availability, b.availability):
        length = (overlap.end - overlap.start) // SECONDS_PER_MINUTE
        feasible = min(upper, length)
        if feasible < lower:
            continue
        # Overlaps arrive ordered by (weekday, start): a strictly longer
        # duration is the only reason to replace the current best.
        if best is None or feasible > best.duration_minutes:
            best = SessionChoice(overlap.weekday, overlap.start, feasible)
    return best


"""Lexicographically first common canonical slug."""


def choose_campus(common: Iterable[str]) -> str | None:
    options = sorted(set(common))
    canonical = [campus for campus in options if campus in CANONICAL_CAMPUSES]
    if canonical:
        return canonical[0]
    return options[0] if options else None


def choose_meeting(a: MatchingProfile, b: MatchingProfile) -> MeetingChoice | None:
    common_formats = a.meeting_formats & b.meeting_formats
    common_campus = choose_campus(a.campuses & b.campuses)
    for meeting_format in FORMAT_PREFERENCE:
        if meeting_format not in common_formats:
            continue
        if meeting_format not in PHYSICAL_FORMATS:
            return MeetingChoice(meeting_format, None)
        if common_campus is not None:
            return MeetingChoice(meeting_format, common_campus)
    return None


"""All hard constraints; None means incompatible."""


def evaluate_pair(a: MatchingProfile, b: MatchingProfile) -> PairEvaluation | None:
    if a.request_id == b.request_id or a.user_id == b.user_id:
        return None
    if a.course_key != b.course_key:
        return None
    objectives = a.study_objectives & b.study_objectives
    if not objectives:
        return None
    capacity = capacity_intersection(a, b)
    if capacity is None:
        return None
    meeting = choose_meeting(a, b)
    if meeting is None:
        return None
    session = choose_session(a, b)
    if session is None:
        return None
    return PairEvaluation(capacity, session, meeting, tuple(sorted(objectives)))


"""earliest created_at, then smallest UUID."""


def first_request(a: MatchingProfile, b: MatchingProfile) -> MatchingProfile:
    return min((a, b), key=lambda p: (p.created_at, p.request_id.int))


"""Symmetric group compromise both students consent to.
    Raises ``pydantic.ValidationError`` if the result is not a valid group.
"""


def build_group_spec(
    a: MatchingProfile, b: MatchingProfile, evaluation: PairEvaluation
) -> StudyGroupCreate:
    ambition = (
        a.academic_ambition
        if a.academic_ambition == b.academic_ambition
        else AcademicAmbition.BALANCED
    )
    collaboration = (
        a.collaboration_preference
        if a.collaboration_preference == b.collaboration_preference
        else CollaborationPreference.PEER_COLLABORATION
    )
    return StudyGroupCreate(
        type=GroupType.STUDY,
        course_name=first_request(a, b).course,
        course_code=None,
        description=None,
        max_members=evaluation.capacity,
        study_objectives=list(evaluation.objectives),
        academic_ambition=ambition,
        collaboration_preference=collaboration,
        meeting_format=evaluation.meeting.meeting_format,
        campus=evaluation.meeting.campus,
        weekday=evaluation.session.weekday,
        start_time=evaluation.session.start_time,
        end_time=evaluation.session.end_time,
    )


"""returns shared objectives / all objectives as reduced fraction"""


def objective_similarity(a: MatchingProfile, b: MatchingProfile) -> Fraction:
    union = a.study_objectives | b.study_objectives
    if not union:
        return Fraction(0)
    return Fraction(len(a.study_objectives & b.study_objectives), len(union))


"""produces 2 = perfect match, 1 = one step apart, 0 = two steps apart"""


def ambition_similarity(a: MatchingProfile, b: MatchingProfile) -> int:
    return 2 - abs(
        AMBITION_ORDINAL[a.academic_ambition] - AMBITION_ORDINAL[b.academic_ambition]
    )


"""return matrix score for collaboration preference, 2 = perfect match, 1 = one step apart, 0 =  apart"""


def collaboration_score(first: str, second: str) -> int:
    key = (first, second)
    if key in _COLLABORATION_MATRIX:
        return _COLLABORATION_MATRIX[key]
    return _COLLABORATION_MATRIX[(second, first)]


def rank_key(
    anchor: MatchingProfile, candidate: MatchingProfile, evaluation: PairEvaluation
) -> tuple:
    return (
        -objective_similarity(anchor, candidate),
        -ambition_similarity(anchor, candidate),
        -collaboration_score(
            anchor.collaboration_preference, candidate.collaboration_preference
        ),
        -evaluation.session.duration_minutes,
        candidate.updated_at,
        candidate.request_id.int,
    )


"""Compatible candidates, best first; those whose group spec is invalid are dropped."""


def rank_candidates(
    anchor: MatchingProfile,
    candidates: Sequence[MatchingProfile],
    suppressed: frozenset[UUID] | set[UUID] = frozenset(),
) -> list[RankedCandidate]:
    ranked: list[tuple[tuple, RankedCandidate]] = []
    for candidate in candidates:
        if candidate.request_id in suppressed:
            continue
        evaluation = evaluate_pair(anchor, candidate)
        if evaluation is None:
            continue
        try:
            spec = build_group_spec(anchor, candidate, evaluation)
        except ValidationError:
            continue
        ranked.append(
            (
                rank_key(anchor, candidate, evaluation),
                RankedCandidate(candidate, evaluation, spec),
            )
        )
    ranked.sort(key=lambda item: item[0])
    return [item for _, item in ranked]
