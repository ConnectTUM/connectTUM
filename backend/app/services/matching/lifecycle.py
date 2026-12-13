"""

The caller passes the authenticated user's id; nothing is taken from the
request body except preferences. Every mutation is one transaction that:

    1. discovers ids without locks,
    2. locks requests (UUID order) ,proposal, participants,
    3. revalidates (`StaleDiscovery rollback and bounded retry),
    4. reconciles an expired/incomplete proposal first (committed on its own,
       then the operation restarts),
    5. applies the transition, stages notifications and commits once.

Callers must read current_user.id before calling: a retry rolls the
session back, which expires every ORM object loaded by the dependencies.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, time
from typing import Literal
from uuid import UUID, uuid4

from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.matching_config import MatchingSettings, matching_settings
from app.core.matching_errors import (
    MatchingConflictError,
    MatchingErrorCode,
    ProposalNotFoundError,
    body_validation_error,
)
from app.enums.matching import MatchingStatus, ParticipantDecision, ProposalStatus
from app.models.matching import MatchingAvailabilitySlot, MatchingRequest
from app.schemas.matching import (
    MatchingRequestUpsert,
    MatchingStateResponse,
    MatchProposalResponse,
)
from app.services.group import normalize_course
from app.services.matching import repository as repo
from app.services.matching import transitions, views
from app.services.matching.campus import CampusValidationError, normalize_campuses
from app.services.matching.repository import ProposalGraph
from app.services.matching.transactions import (
    RetriesExhausted,
    StaleDiscovery,
    run_unit_of_work,
    utc_now,
)

POSTGRES_INT_MAX = 2_147_483_647

Decision = Literal[ParticipantDecision.ACCEPTED, ParticipantDecision.DECLINED]


@dataclass(frozen=True, slots=True)
class NormalizedPreferences:
    course: str
    study_objectives: frozenset[str]
    academic_ambition: str
    collaboration_preference: str
    meeting_formats: frozenset[str]
    campuses: tuple[str, ...]
    min_capacity: int
    max_capacity: int
    min_session_duration: int
    max_session_duration: int
    availability: frozenset[tuple[int, time, time]]


"""422 on failure"""


def normalize_preferences(payload: MatchingRequestUpsert) -> NormalizedPreferences:
    try:
        campuses = tuple(normalize_campuses(payload.campuses))
    except CampusValidationError as exc:
        raise body_validation_error("campuses", str(exc)) from None
    if payload.max_capacity > POSTGRES_INT_MAX:
        raise body_validation_error("max_capacity", "capacity is out of range")
    if not normalize_course(payload.course):
        raise body_validation_error("course", "course must contain non-whitespace text")
    return NormalizedPreferences(
        course=payload.course,
        study_objectives=frozenset(o.value for o in payload.study_objectives),
        academic_ambition=payload.academic_ambition.value,
        collaboration_preference=payload.collaboration_preference.value,
        meeting_formats=frozenset(f.value for f in payload.meeting_formats),
        campuses=campuses,
        min_capacity=payload.min_capacity,
        max_capacity=payload.max_capacity,
        min_session_duration=payload.min_session_duration,
        max_session_duration=payload.max_session_duration,
        availability=frozenset(
            (int(s.weekday), s.available_from, s.available_until)
            for s in payload.availability
        ),
    )


def stored_snapshot(
    request: MatchingRequest, slots: list[MatchingAvailabilitySlot]
) -> NormalizedPreferences:
    return NormalizedPreferences(
        course=request.course,
        study_objectives=frozenset(request.study_objectives),
        academic_ambition=request.academic_ambition,
        collaboration_preference=request.collaboration_preference,
        meeting_formats=frozenset(request.meeting_formats),
        campuses=tuple(sorted(request.campuses)),
        min_capacity=request.min_capacity,
        max_capacity=request.max_capacity,
        min_session_duration=request.min_session_duration,
        max_session_duration=request.max_session_duration,
        availability=frozenset(
            (s.weekday, s.available_from, s.available_until) for s in slots
        ),
    )


def _assign_preferences(request: MatchingRequest, prefs: NormalizedPreferences) -> None:
    request.course = prefs.course
    request.course_key = normalize_course(prefs.course)
    request.study_objectives = sorted(prefs.study_objectives)
    request.academic_ambition = prefs.academic_ambition
    request.collaboration_preference = prefs.collaboration_preference
    request.meeting_formats = sorted(prefs.meeting_formats)
    request.campuses = list(prefs.campuses)
    request.min_capacity = prefs.min_capacity
    request.max_capacity = prefs.max_capacity
    request.min_session_duration = prefs.min_session_duration
    request.max_session_duration = prefs.max_session_duration


def _add_slots(
    session: AsyncSession, request_id: UUID, prefs: NormalizedPreferences
) -> None:
    for weekday, start, end in sorted(prefs.availability):
        session.add(
            MatchingAvailabilitySlot(
                id=uuid4(),
                request_id=request_id,
                weekday=weekday,
                available_from=start,
                available_until=end,
            )
        )


# Old rows are deleted before identical tuples inserted, uq_matching_slot cant fire on unchanged slots.
async def _replace_slots(
    session: AsyncSession, request_id: UUID, prefs: NormalizedPreferences
) -> None:

    await session.execute(
        delete(MatchingAvailabilitySlot)
        .where(MatchingAvailabilitySlot.request_id == request_id)
        .execution_options(synchronize_session=False)
    )
    await session.flush()
    _add_slots(session, request_id, prefs)


@dataclass
class _LockedRequest:
    request: MatchingRequest
    graph: ProposalGraph | None


async def _lock_own_request(session: AsyncSession, request_id: UUID) -> _LockedRequest:
    participation = await repo.active_participation(session, request_id)
    if participation is None:
        locked = await repo.lock_requests(session, [request_id])
        request = locked.get(request_id)
        if request is None:
            raise StaleDiscovery
        if await repo.active_participation(session, request_id) is not None:
            raise StaleDiscovery
        return _LockedRequest(request, None)

    request_ids = await repo.participant_request_ids(session, participation.proposal_id)
    graph = await repo.lock_proposal_graph(
        session, participation.proposal_id, request_ids
    )
    if graph is None or request_id not in graph.requests:
        raise StaleDiscovery
    mine = graph.participant(request_id)
    if mine is None or not mine.active:
        raise StaleDiscovery
    return _LockedRequest(graph.requests[request_id], graph)


async def _reconcile_and_restart(
    session: AsyncSession,
    graph: ProposalGraph | None,
    now: datetime,
    settings: MatchingSettings,
) -> None:
    if graph is not None and transitions.needs_reconciliation(graph, now):
        await transitions.apply_reconciliation(session, graph, now, settings=settings)
        await session.commit()
        raise StaleDiscovery


async def _run(session: AsyncSession, operation, settings: MatchingSettings):
    try:
        return await run_unit_of_work(
            session, operation, attempts=settings.lock_retry_attempts + 1
        )
    except RetriesExhausted:
        raise MatchingConflictError(MatchingErrorCode.MATCHING_CONFLICT) from None


"""expire/cancel pending proposal if needed, commit, return True if changed"""


async def reconcile_proposal(
    session: AsyncSession,
    proposal_id: UUID,
    *,
    now: datetime | None = None,
    settings: MatchingSettings = matching_settings,
) -> bool:
    async def operation() -> bool:
        current = now or utc_now()
        proposal = await repo.get_proposal(session, proposal_id)
        if proposal is None or proposal.status != ProposalStatus.PENDING.value:
            return False
        request_ids = await repo.participant_request_ids(session, proposal_id)
        if len(request_ids) >= 2 and current < proposal.expires_at:
            return False
        graph = await repo.lock_proposal_graph(session, proposal_id, request_ids)
        if graph is None:
            return False
        changed = await transitions.apply_reconciliation(
            session, graph, current, settings=settings
        )
        if changed:
            await session.commit()
        return changed

    return await _run(session, operation, settings)


async def get_matching_state(
    session: AsyncSession,
    user_id: UUID,
    *,
    now: datetime | None = None,
    settings: MatchingSettings = matching_settings,
) -> MatchingStateResponse:
    request = await repo.get_request_by_user(session, user_id)
    if request is None:
        return views.inactive_state()
    if request.status == MatchingStatus.PROPOSAL_PENDING.value:
        participation = await repo.active_participation(session, request.id)
        if participation is not None and await reconcile_proposal(
            session, participation.proposal_id, now=now, settings=settings
        ):
            request = await repo.get_request_by_user(session, user_id)
    return await views.build_state(session, request)


async def upsert_matching_request(
    session: AsyncSession,
    user_id: UUID,
    payload: MatchingRequestUpsert,
    *,
    now: datetime | None = None,
    settings: MatchingSettings = matching_settings,
) -> MatchingStateResponse:
    prefs = normalize_preferences(payload)

    async def operation() -> None:
        current = now or utc_now()
        request_id = await repo.request_id_for_user(session, user_id)

        if request_id is None:
            request = MatchingRequest(id=uuid4(), user_id=user_id)
            _assign_preferences(request, prefs)
            request.status = MatchingStatus.SEARCHING.value
            request.preference_version = 1
            request.created_at = current
            request.updated_at = current
            session.add(request)
            await session.flush()  # unique user_id race -> IntegrityError -> retry
            _add_slots(session, request.id, prefs)
            await session.commit()
            return

        locked = await _lock_own_request(session, request_id)
        await _reconcile_and_restart(session, locked.graph, current, settings)
        request = locked.request
        changed = (
            stored_snapshot(request, await repo.load_slots(session, request.id))
            != prefs
        )
        active_states = (
            MatchingStatus.SEARCHING.value,
            MatchingStatus.PROPOSAL_PENDING.value,
        )
        if request.status in active_states and not changed:
            await session.rollback()  # nothing to write; releases the locks
            return

        if locked.graph is not None:
            await transitions.apply_cancel(
                session,
                locked.graph,
                current,
                actor_request_id=request.id,
                settings=settings,
            )
        if changed:
            _assign_preferences(request, prefs)
            await _replace_slots(session, request.id, prefs)
            request.preference_version = request.preference_version + 1
        request.status = MatchingStatus.SEARCHING.value
        request.updated_at = current
        await session.commit()

    await _run(session, operation, settings)
    return await get_matching_state(session, user_id, now=now, settings=settings)


async def stop_matching(
    session: AsyncSession,
    user_id: UUID,
    *,
    now: datetime | None = None,
    settings: MatchingSettings = matching_settings,
) -> MatchingStateResponse:

    async def operation() -> None:
        current = now or utc_now()
        request_id = await repo.request_id_for_user(session, user_id)
        if request_id is None:
            return
        locked = await _lock_own_request(session, request_id)
        await _reconcile_and_restart(session, locked.graph, current, settings)
        request = locked.request
        if locked.graph is not None:
            await transitions.apply_cancel(
                session,
                locked.graph,
                current,
                actor_request_id=request.id,
                settings=settings,
            )
        elif request.status == MatchingStatus.INACTIVE.value:
            await session.rollback()
            return
        request.status = MatchingStatus.INACTIVE.value
        request.updated_at = current
        await session.commit()

    await _run(session, operation, settings)
    return await get_matching_state(session, user_id, now=now, settings=settings)


async def resume_matching(
    session: AsyncSession,
    user_id: UUID,
    *,
    now: datetime | None = None,
    settings: MatchingSettings = matching_settings,
) -> MatchingStateResponse:

    async def operation() -> None:
        current = now or utc_now()
        request_id = await repo.request_id_for_user(session, user_id)
        if request_id is None:
            raise MatchingConflictError(MatchingErrorCode.MATCHING_NOT_RESUMABLE)
        locked = await _lock_own_request(session, request_id)
        await _reconcile_and_restart(session, locked.graph, current, settings)
        request = locked.request
        if request.status == MatchingStatus.SEARCHING.value:
            await session.rollback()
            return
        if request.status != MatchingStatus.SUSPENDED.value:
            raise MatchingConflictError(MatchingErrorCode.MATCHING_NOT_RESUMABLE)
        request.status = MatchingStatus.SEARCHING.value
        request.updated_at = current
        await session.commit()

    await _run(session, operation, settings)
    return await get_matching_state(session, user_id, now=now, settings=settings)


async def _own_request_id_for_proposal(
    session: AsyncSession, user_id: UUID, proposal_id: UUID
) -> UUID:
    request_id = await repo.request_id_for_user(session, user_id)
    if request_id is None:
        raise ProposalNotFoundError
    if await repo.get_participant(session, proposal_id, request_id) is None:
        raise ProposalNotFoundError
    return request_id


async def get_proposal(
    session: AsyncSession,
    user_id: UUID,
    proposal_id: UUID,
    *,
    now: datetime | None = None,
    settings: MatchingSettings = matching_settings,
) -> MatchProposalResponse:
    """GET /matching/proposals/{id} - participants only, 404 otherwise."""
    request_id = await _own_request_id_for_proposal(session, user_id, proposal_id)
    await reconcile_proposal(session, proposal_id, now=now, settings=settings)
    return await views.build_proposal_response(session, proposal_id, request_id)


async def decide_proposal(
    session: AsyncSession,
    user_id: UUID,
    proposal_id: UUID,
    decision: Decision,
    *,
    now: datetime | None = None,
    settings: MatchingSettings = matching_settings,
) -> MatchProposalResponse:

    async def operation() -> UUID:
        current = now or utc_now()
        request_id = await _own_request_id_for_proposal(session, user_id, proposal_id)
        request_ids = await repo.participant_request_ids(session, proposal_id)
        graph = await repo.lock_proposal_graph(session, proposal_id, request_ids)
        if graph is None:
            raise ProposalNotFoundError
        me = graph.participant(request_id)
        if me is None:
            raise StaleDiscovery

        if transitions.needs_reconciliation(graph, current):
            await transitions.apply_reconciliation(
                session, graph, current, settings=settings
            )
            await session.commit()  # commit expiry before returning a conflict

        if me.decision == decision.value:
            return request_id  # idempotent replay; never creates another group
        if me.decision != ParticipantDecision.PENDING.value:
            raise MatchingConflictError(MatchingErrorCode.DECISION_CONFLICT)
        if graph.proposal.status == ProposalStatus.EXPIRED.value:
            raise MatchingConflictError(MatchingErrorCode.PROPOSAL_EXPIRED)
        if graph.proposal.status != ProposalStatus.PENDING.value:
            raise MatchingConflictError(MatchingErrorCode.PROPOSAL_CLOSED)

        for participant in graph.participants:
            request = graph.requests[participant.request_id]
            if (
                not participant.active
                or request.status != MatchingStatus.PROPOSAL_PENDING.value
                or request.preference_version != participant.preference_version
            ):
                raise MatchingConflictError(MatchingErrorCode.MATCHING_CONFLICT)

        if decision == ParticipantDecision.DECLINED:
            await transitions.apply_decline(
                session, graph, request_id, current, settings=settings
            )
        else:
            await transitions.apply_acceptance(
                session, graph, request_id, current, settings=settings
            )
        await session.commit()
        return request_id

    request_id = await _run(session, operation, settings)
    return await views.build_proposal_response(session, proposal_id, request_id)
