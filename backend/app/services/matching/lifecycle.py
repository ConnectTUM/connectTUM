"""Manage the authenticated user's matching request and proposal decisions.

Routes pass a trusted user UUID captured before any rollback can expire
the account object. The lifecycle looks up that user's unique request and
checks participation separately for each proposal. The worker also calls
reconcile_proposal directly on IDs discovered by its scans.

Each attempt samples UTC before discovery and lock acquisition unless the
caller supplies a fixed now. Checks and writes use that same instant even
after a lock wait. A retry samples again unless now was supplied.

The operation commits its own changes. Request mutations can first commit
reconciliation and restart discovery. Decisions can commit reconciliation
before reporting a conflict. Response queries run outside the mutation's
retry loop, so an error building a view cannot undo an earlier commit.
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


# Compare submissions with stored preferences independently of objective,
# format and slot order. Campuses are sorted after normalization. The display
# course and individual slot boundaries remain significant even when two
# submissions yield the same course key or merged availability.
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
    """Prepare a validated full submission for comparison and persistence.

    Use enum values, canonicalize campus text and preserve the validated
    display course. The lookup key must contain text after whitespace
    removal. The capacity ceiling matches PostgreSQL's signed integer range.

    Raises:
        RequestValidationError: For invalid normalized campuses, excessive
            maximum capacity or an empty course key. These field errors
            surface as HTTP 422 before the upsert attempt loop.
    """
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
    """Reconstruct the comparison value from persisted preferences and slots.

    The caller supplies separately queried slots for the locked request.
    Status, timestamps, version and the derived course key are excluded.
    """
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
    """Copy normalized preferences and derive the whitespace-free lowercase key.

    Sort unordered objectives and formats for storage. The caller manages
    availability, status, timestamps and version changes separately.
    """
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
    """Stage each distinct weekly slot with a new ID in day and time order.

    Keep overlapping windows separate in storage. Compatibility merges
    them only when evaluating a pair.
    """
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


async def _replace_slots(
    session: AsyncSession, request_id: UUID, prefs: NormalizedPreferences
) -> None:
    """Replace all slots in the locked request's transaction.

    Delete and flush before staging replacements so retained time tuples
    satisfy uq_matching_slot. The bulk delete skips ORM synchronization.
    Callers use a separate query to read the saved slots again.
    """
    await session.execute(
        delete(MatchingAvailabilitySlot)
        .where(MatchingAvailabilitySlot.request_id == request_id)
        .execution_options(synchronize_session=False)
    )
    await session.flush()
    _add_slots(session, request_id, prefs)


@dataclass
class _LockedRequest:
    """Hold the owner's locked row and any verified active participation graph."""

    request: MatchingRequest
    graph: ProposalGraph | None


async def _lock_own_request(session: AsyncSession, request_id: UUID) -> _LockedRequest:
    """Lock a request ID already resolved from the authenticated user.

    Discover active participation without locks. If absent, lock just the
    request and repeat the participation check. Otherwise discover all
    participant IDs before locking requests in ascending UUID order, the
    proposal, then participants in request ID order. The repository checks
    both the locked participants and request keys against discovery.

    Returns:
        The locked request alone or with the graph in which it remains active.
        Proposal status and deadlines are checked separately.

    Raises:
        StaleDiscovery: If a row disappeared, graph membership changed or
            the owner's active participation no longer agrees with discovery.
    """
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
    """Commit any required cancellation or expiry before a request mutation.

    Raises:
        StaleDiscovery: After committing a repair, so the next attempt
            discovers the new state and acquires fresh locks. This consumes
            an attempt even though the repair succeeded. Subsequent rollback
            or exhaustion leaves that repair committed.
    """
    if graph is not None and transitions.needs_reconciliation(graph, now):
        await transitions.apply_reconciliation(session, graph, now, settings=settings)
        await session.commit()
        raise StaleDiscovery


async def _run(session: AsyncSession, operation, settings: MatchingSettings):
    """Run a lifecycle operation with one extra pass in the shared budget.

    With lock_retry_attempts set to three, the initial call and up to three
    retries share four attempts. A restart after reconciliation draws from
    the same budget as a stale read or retryable database failure.

    Raises:
        MatchingConflictError: With matching_conflict (HTTP 409) on exhaustion.
            Explicit business conflicts raised by the operation propagate
            without using the remaining retry passes.
    """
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
    """Recheck a potentially incomplete or expired proposal for API or worker use.

    Skip locking for a missing or closed proposal, or a pending one with at
    least two participants and time remaining. Otherwise lock the discovered
    graph and evaluate it again using the attempt's original timestamp.
    Missing participants take priority over an elapsed deadline.

    Returns:
        True after committing a cancellation or expiry and its notifications.
        Return False without committing if the proposal disappears or needs
        no change. The caller's session can still have an open transaction.
    """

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
    """Read the owner's saved search, reconciling an active proposal if needed.

    A missing request yields inactive state with no preferences. For a
    proposal_pending request, an active participant row identifies the
    proposal to check. A committed repair triggers a fresh request lookup.
    Without active participation, the view can report proposal_pending with
    a null proposal ID until the worker repairs the orphan.

    The request, participation and preferences are separate reads. Concurrent
    changes can be visible between them.
    """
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
    """Start or update a search using a complete preference submission.

    A first submission commits a searching request at version one and its
    slots. The unique user constraint resolves concurrent first inserts
    at flush, allowing a losing attempt to retry against the saved row.
    Later submissions lock the existing request and reconcile first.
    Unchanged searching or proposal_pending requests roll back without
    disturbing any live proposal. Unchanged inactive, suspended or completed
    requests restart searching with their existing preferences and version.

    An edit cancels any remaining active proposal, releases and notifies the
    partner, replaces preferences and slots and increments the version. These
    writes and the return to searching commit together. Declined, expired,
    cancelled and completed proposals suppress the pair while both recorded
    versions still match, so an unchanged restart preserves suppression.

    Returns:
        A fresh state read after the operation. Partner selection happens
        independently in the worker.
    """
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
    """Stop searching while retaining preferences, slots and proposal history.

    A missing request requires no insert. An already inactive request with
    no active graph releases its lock by rollback. After reconciliation,
    cancel any remaining active proposal and commit the partner's release
    and notification with the owner's inactive status. Stopping also works
    from suspended or completed and leaves any resulting group intact.

    Returns:
        The owner's reloaded state. An existing row keeps its version, so
        stopping alone cannot lift historical pair suppression.
    """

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
    """Resume a suspended request without changing preferences or version.

    Reconcile any active graph before testing status. A searching request
    is a successful no-op that rolls back to release locks. For suspended
    state, commit searching status and the new update time, then read the
    state again. Previous proposal suppression still applies.

    Raises:
        MatchingConflictError: With matching_not_resumable for a missing
            request or any state other than suspended or searching after
            reconciliation. A prior repair can already be committed.
    """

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
    """Resolve proposal access through the user's persisted request.

    Inactive participation still grants access to retained history. Decision
    handling checks membership again on the locked graph.

    Raises:
        ProposalNotFoundError: If the user lacks a request or a participant
            row for this proposal. Both cases use the same HTTP 404.
    """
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
    """Authorize a participant, reconcile the proposal and build their view.

    Pending and closed proposals are readable while the necessary rows
    survive. This read can commit expiry or cancellation before loading the
    response, including cancellation after a partner account was deleted.

    Raises:
        ProposalNotFoundError: If participation cannot be established or
            the view can no longer resolve both participants.
    """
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
    """Record acceptance or decline for the caller's own participation.

    Each attempt verifies access and locks the discovered graph. Commit any
    required reconciliation before comparing decisions. A matching decision
    is replayable even on a closed proposal. A different recorded decision
    takes precedence over expired or closed status in conflict reporting.

    A new decision requires a pending proposal, active participants and
    proposal_pending requests at the captured versions. Decline closes the
    proposal. The first acceptance commits only that decision and its time.
    Mutual acceptance commits the final decision, group, memberships, state
    changes and completion notifications together. A failure before that
    commit can roll back all these writes while preserving the first acceptance.

    Returns:
        A newly queried participant view. An unchanged replay without repair
        leaves the transaction and locks for the caller's session cleanup.

    Raises:
        ProposalNotFoundError: If access, the proposal or required view rows
            are missing.
        MatchingConflictError: For a conflicting decision, expired or closed
            proposal, inconsistent participation or exhausted retry budget.
    """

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
            await session.commit()  # Persist cancellation or expiry before replay.

        # A repair above has already released locks. The configured session
        # keeps attributes after commit, so these checks can still read the
        # recorded decision and the terminal status without another query.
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
