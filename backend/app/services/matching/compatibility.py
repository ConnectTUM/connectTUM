"""Evaluate weekly study preferences and rank partners for one request.

The repository supplies snapshots with normalized keys. A pair must pass
evaluate_pair and produce a valid StudyGroupCreate before scores can affect
its position. Selection is deterministic for fixed snapshots with distinct
request IDs. The engine owns search eligibility, concurrent state checks and
persistence. Ranking only compares candidates supplied for this anchor.
"""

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
    """Represent one local weekday interval in whole seconds since midnight.

    Weekdays run from Monday (1) through Sunday (7). Treat intervals as
    [start, end) within one day. The calculation uses wall time directly,
    without dates, time zone conversion or daylight saving adjustments.
    """

    weekday: int
    start: int
    end: int


@dataclass(frozen=True, slots=True)
class MatchingProfile:
    """Capture one request version independently of the ORM session.

    The lifecycle preserves the display course and derives course_key with
    normalize_course in the group service. It removes whitespace and lowercases
    the text, preserving punctuation. Matching compares keys exactly and has
    no separate course-code lookup.

    Objectives, formats and normalized campuses are unordered. Availability
    can still contain overlapping windows. Capacity counts total members and
    session bounds count whole minutes. The engine compares preference_version
    under lock before reusing a result based on this snapshot.
    """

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
    """Describe one weekly start and a feasible whole-minute duration."""

    weekday: int
    start: int  # seconds since midnight
    duration_minutes: int

    @property
    def end(self) -> int:
        """Return the end in seconds on the same weekday as the start."""
        return self.start + self.duration_minutes * SECONDS_PER_MINUTE

    @property
    def start_time(self) -> time:
        """Return the local start time for the proposed group schedule."""
        return seconds_to_time(self.start)

    @property
    def end_time(self) -> time:
        """Return the local end time for the proposed group schedule."""
        return seconds_to_time(self.end)


@dataclass(frozen=True, slots=True)
class MeetingChoice:
    """Pair a shared format with a campus for physical meetings only."""

    meeting_format: MeetingFormat
    campus: str | None


@dataclass(frozen=True, slots=True)
class PairEvaluation:
    """Record feasible group details and sorted common objective codes."""

    capacity: int
    session: SessionChoice
    meeting: MeetingChoice
    objectives: tuple[str, ...]


@dataclass(frozen=True, slots=True)
class RankedCandidate:
    """Keep the candidate, pair choices and validated group spec together."""

    candidate: MatchingProfile
    evaluation: PairEvaluation
    spec: StudyGroupCreate


def time_to_seconds(value: time) -> int:
    """Read wall-clock seconds, discarding microseconds and ignoring offsets.

    Request validation rejects offsets but permits fractional seconds. Both
    endpoints are truncated, so the computed start can precede a fractional
    input start by less than a second.
    """
    return value.hour * 3600 + value.minute * 60 + value.second


def seconds_to_time(value: int) -> time:
    """Convert whole seconds since midnight to an offset-free local time.

    Raises:
        ValueError: If the value falls outside 0 through 86399. The next
            midnight cannot be represented as the end of the current day.
    """
    if not 0 <= value < 24 * 3600:
        raise ValueError("time outside a single day")
    return time(value // 3600, (value % 3600) // 60, value % 60)


def window(weekday: int, start: time, end: time) -> AvailabilityWindow:
    """Convert a validated same-day slot to the evaluator's second precision."""
    return AvailabilityWindow(
        int(weekday), time_to_seconds(start), time_to_seconds(end)
    )


"returns a dict mapping weekday to a list of merged intervals (start, end) in seconds since midnight."


def merge_windows(
    windows: Iterable[AvailabilityWindow],
) -> dict[int, list[tuple[int, int]]]:
    """Combine continuous availability for one request, separately by day.

    Returns:
        A weekday map of sorted (start, end) pairs in seconds. Sorting by
        weekday, start and end makes the last merged interval the only one
        that can overlap or touch the next window. Adjacent slots can thus
        support a session longer than either slot alone.
    """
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
    """Find common intervals in ascending weekday and start order.

    Merge each schedule first. On shared weekdays, emit the later start and
    earlier end only when they enclose positive time. Two students available
    on opposite sides of a single boundary share no usable interval.

    Advance the interval ending first (the second on ties), since it cannot
    overlap a later interval in the other merged list.
    """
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
    """Choose the highest shared limit on total group membership.

    The inclusive intersection runs from max(minima) to min(maxima).
    Return its upper endpoint even for a single shared value, or None for
    disjoint ranges. Only two participants are initially proposed, even
    when both prefer a larger capacity.
    """
    upper = min(a.max_capacity, b.max_capacity)
    lower = max(a.min_capacity, b.min_capacity)
    return upper if upper >= lower else None


def duration_bounds(a: MatchingProfile, b: MatchingProfile) -> tuple[int, int] | None:
    """Return the inclusive common duration range in minutes, or None.

    The larger minimum may equal the smaller maximum. Actual availability
    can further limit the usable duration.
    """
    lower = max(a.min_session_duration, b.min_session_duration)
    upper = min(a.max_session_duration, b.max_session_duration)
    return (lower, upper) if lower <= upper else None


"""Longest duration, then earliest weekday, then earliest start.
    For each overlap: length = floor(minutes), feasible = min(upper, length), require feasible >= lower. The session starts at the overlap start and
    never extends beyond the overlap (no rounding outside availability, no cross-midnight slots).
"""


def choose_session(a: MatchingProfile, b: MatchingProfile) -> SessionChoice | None:
    """Choose the longest feasible session, then earliest weekday and start.

    For common duration bounds [lower, upper] and an overlap [start, end)
    in seconds, try min(upper, (end - start) // 60) minutes at start.
    Discard any result below lower. A partial trailing minute cannot count
    toward the minimum, and separate overlaps cannot be combined.

    Returns:
        The best session or None if the bounds are disjoint or no single
        overlap fits. Even though a request can specify a 1440-minute
        minimum, no same-day slot ending before midnight can satisfy it.
    """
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
    """Select from the normalized identifiers shared by both requests.

    Return the lexically smallest canonical identifier if available, then
    fall back to the smallest custom identifier. The order of names in
    CANONICAL_CAMPUSES is immaterial. An empty intersection yields None.
    """
    options = sorted(set(common))
    canonical = [campus for campus in options if campus in CANONICAL_CAMPUSES]
    if canonical:
        return canonical[0]
    return options[0] if options else None


def choose_meeting(a: MatchingProfile, b: MatchingProfile) -> MeetingChoice | None:
    """Select the first feasible shared format or return None.

    Online wins whenever shared and carries no campus. Otherwise prefer
    in-person over hybrid and require a shared campus for either. Hybrid
    requires explicit agreement on hybrid from both students.
    """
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
    """Apply mandatory compatibility rules independently of candidate rank.

    Require distinct request and user IDs, equal course keys, at least one
    common academic objective, intersecting capacities, a shared meeting
    option and a session satisfying both schedules and duration ranges.
    Ambition and collaboration differences never veto a pair here.

    Returns:
        The selected details with every shared objective in lexical order,
        or None on the first failed condition. The caller handles suppression
        and group schema validation separately.
    """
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
    """Select the display course source by earliest creation, then lowest UUID.

    This rule is independent of which request initiated the search.
    """
    return min((a, b), key=lambda p: (p.created_at, p.request_id.int))


"""Symmetric group compromise both students consent to.
    Raises ``pydantic.ValidationError`` if the result is not a valid group.
"""


def build_group_spec(
    a: MatchingProfile, b: MatchingProfile, evaluation: PairEvaluation
) -> StudyGroupCreate:
    """Validate a concrete study group proposal from an evaluated pair.

    Use the earlier request's course spelling, set the course code and
    description to None and carry over common objectives, maximum membership,
    meeting and schedule. Preserve equal academic ambitions and collaboration
    preferences independently. Differences yield balanced ambition and peer
    collaboration respectively, even for complementary support roles.

    Reversing the pair gives the same specification. Group creation still
    requires participant acceptance in the proposal lifecycle.

    Raises:
        ValidationError: If StudyGroupCreate rejects the selected fields.
    """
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
    """Return exact Jaccard similarity, |A intersection B| / |A union B|.

    For compatible pairs the fraction is positive and reaches one for
    identical objective sets. An empty union yields zero defensively.
    """
    union = a.study_objectives | b.study_objectives
    if not union:
        return Fraction(0)
    return Fraction(len(a.study_objectives & b.study_objectives), len(union))


"""produces 2 = perfect match, 1 = one step apart, 0 = two steps apart"""


def ambition_similarity(a: MatchingProfile, b: MatchingProfile) -> int:
    """Score ambition as 2 minus the absolute difference in ordinal levels.

    Pass-oriented, balanced and high achievement occupy levels 0, 1 and 2.
    Equal levels score 2, adjacent levels 1 and opposite extremes 0.
    """
    return 2 - abs(
        AMBITION_ORDINAL[a.academic_ambition] - AMBITION_ORDINAL[b.academic_ambition]
    )


"""return matrix score for collaboration preference, 2 = perfect match, 1 = one step apart, 0 =  apart"""


def collaboration_score(first: str, second: str) -> int:
    """Look up the symmetric score for two collaboration roles.

    Two peers or a seeker paired with an offerer score 2. A peer with either
    support role or two offerers score 1. Two seekers score 0 and remain
    eligible. The matrix stores one orientation of each unordered pair.
    """
    key = (first, second)
    if key in _COLLABORATION_MATRIX:
        return _COLLABORATION_MATRIX[key]
    return _COLLABORATION_MATRIX[(second, first)]


def rank_key(
    anchor: MatchingProfile, candidate: MatchingProfile, evaluation: PairEvaluation
) -> tuple:
    """Build the ascending lexicographic sort key for a feasible candidate.

    Maximize objective similarity, then ambition similarity, collaboration
    score and selected session minutes, in that order. Negating these values
    puts larger values first. Only an exact tie reaches the earlier candidate
    updated_at and finally the smaller numeric request UUID.

    Each component takes precedence over all later ones. Capacity, format,
    campus, weekday and start time have no independent ranking weight.
    """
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
    """Return the supplied candidates that can yield proposals, best first.

    Args:
        anchor: Request against which every candidate is evaluated.
        candidates: Preliminary snapshots from the bounded candidate query.
        suppressed: Partner request IDs excluded by proposal history for
            the current preference versions.

    Returns:
        A possibly empty list sorted by rank_key. Skip suppressed IDs before
        evaluation, then discard incompatible pairs and specifications that
        raise Pydantic ValidationError. The engine can reuse the winning
        specification after rechecking the selected requests.
    """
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
