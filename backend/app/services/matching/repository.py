"""Read matching state and acquire row locks for service transactions.

The engine, lifecycle and reconciliation callers own the session and decide
when to commit, roll back or retry. Only lock_* queries issue FOR UPDATE.
Other reads can guide discovery or recheck state while the caller holds
locks. They reserve no rows on their own. Scans return IDs for later work
and do not claim them for a particular worker.

Entity queries use populate_existing to refresh instances already present
in the session. This does not stabilize results across statements. Request
availability and proposal participants use lazy="raise". Only the anchor
and candidate loaders populate the availability collection. Read participants
separately or use the locked ProposalGraph.

The matching migration (c93a42e7b015) enforces one request per user, one
row per proposal/request pair and at most one active participation per
request. Services maintain version changes, proposal size and consistency
between request status, proposal status and participant flags.
"""

from __future__ import annotations

from dataclasses import dataclass
from uuid import UUID

from sqlalchemy import exists, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased, selectinload

from app.enums.matching import MatchingStatus, ProposalStatus
from app.models.matching import (
    MatchingAvailabilitySlot,
    MatchingRequest,
    MatchProposal,
    MatchProposalParticipant,
)
from app.services.matching.compatibility import MatchingProfile, window
from app.services.matching.transactions import StaleDiscovery

SUPPRESSING_STATUSES = (
    ProposalStatus.DECLINED.value,
    ProposalStatus.EXPIRED.value,
    ProposalStatus.CANCELLED.value,
    ProposalStatus.COMPLETED.value,
)


async def get_request_by_user(
    session: AsyncSession, user_id: UUID
) -> MatchingRequest | None:
    """Refresh the user's unique request in any status, or return None.

    This unlocked state lookup leaves slot loading to the caller.
    """
    return await session.scalar(
        select(MatchingRequest)
        .where(MatchingRequest.user_id == user_id)
        .execution_options(populate_existing=True)
    )


async def request_id_for_user(session: AsyncSession, user_id: UUID) -> UUID | None:
    """Discover a user's request ID across all statuses, or return None.

    An absent row reserves nothing. Concurrent first submissions can race
    until the unique user constraint rejects one insert.
    """
    return await session.scalar(
        select(MatchingRequest.id).where(MatchingRequest.user_id == user_id)
    )


async def load_slots(
    session: AsyncSession, request_id: UUID
) -> list[MatchingAvailabilitySlot]:
    """Read all slots for a request ordered by weekday, start and end.

    Return an empty list if there are none. This separate query neither
    locks slots nor fills the request's availability collection. Preference
    edits compare these rows while holding the parent request lock.
    """
    result = await session.scalars(
        select(MatchingAvailabilitySlot)
        .where(MatchingAvailabilitySlot.request_id == request_id)
        .order_by(
            MatchingAvailabilitySlot.weekday,
            MatchingAvailabilitySlot.available_from,
            MatchingAvailabilitySlot.available_until,
        )
        .execution_options(populate_existing=True)
    )
    return list(result)


async def active_participation(
    session: AsyncSession, request_id: UUID
) -> MatchProposalParticipant | None:
    """Read the request's active participant row, or None if absent.

    The partial unique index uq_active_proposal_request limits the result
    to one. Only the active flag matters here, regardless of decision,
    proposal status or deadline. Callers can repeat this unlocked lookup
    after locking the request to check for a concurrent change.
    """
    return await session.scalar(
        select(MatchProposalParticipant)
        .where(
            MatchProposalParticipant.request_id == request_id,
            MatchProposalParticipant.active.is_(True),
        )
        .execution_options(populate_existing=True)
    )


async def participant_request_ids(
    session: AsyncSession, proposal_id: UUID
) -> list[UUID]:
    """Discover all request IDs for a proposal in ascending UUID order.

    Include inactive history. An empty list cannot distinguish a missing
    proposal from one with no remaining participants. lock_proposal_graph
    checks this preliminary set against the rows found under lock.
    """
    result = await session.scalars(
        select(MatchProposalParticipant.request_id)
        .where(MatchProposalParticipant.proposal_id == proposal_id)
        .order_by(MatchProposalParticipant.request_id)
    )
    return list(result)


async def get_participant(
    session: AsyncSession, proposal_id: UUID, request_id: UUID
) -> MatchProposalParticipant | None:
    """Read a proposal/request pair by its composite key, or return None.

    The lifecycle uses this unlocked membership check for proposal access.
    Inactive participants can still be found after closure.
    """
    return await session.scalar(
        select(MatchProposalParticipant)
        .where(
            MatchProposalParticipant.proposal_id == proposal_id,
            MatchProposalParticipant.request_id == request_id,
        )
        .execution_options(populate_existing=True)
    )


async def get_proposal(
    session: AsyncSession, proposal_id: UUID
) -> MatchProposal | None:
    """Refresh a proposal by ID in any status, or return None.

    This unlocked read loads no participant collection. Reconciliation
    checks the proposal again under lock before applying transitions.
    """
    return await session.scalar(
        select(MatchProposal)
        .where(MatchProposal.id == proposal_id)
        .execution_options(populate_existing=True)
    )


async def list_participants(
    session: AsyncSession, proposal_id: UUID
) -> list[MatchProposalParticipant]:
    """Read all remaining participants by ascending request ID without locks.

    Include inactive rows for historical views. Cascading deletions can
    leave fewer than the two participants originally created, even none.
    """
    result = await session.scalars(
        select(MatchProposalParticipant)
        .where(MatchProposalParticipant.proposal_id == proposal_id)
        .order_by(MatchProposalParticipant.request_id)
        .execution_options(populate_existing=True)
    )
    return list(result)


def _no_active_participation():
    """Build a correlated NOT EXISTS for active rows of the outer request.

    Both candidate discovery and orphan detection use the participant flag
    alone. Inactive history has no effect on this predicate.
    """
    return ~exists().where(
        MatchProposalParticipant.request_id == MatchingRequest.id,
        MatchProposalParticipant.active.is_(True),
    )


async def load_request_with_slots(
    session: AsyncSession, request_id: UUID
) -> MatchingRequest | None:
    """Read an anchor by ID with its availability, or None if absent.

    There is no status or participation filter. selectinload fetches slots
    in a separate query without an ordering guarantee. Neither query locks
    rows, so this snapshot is provisional.
    """
    return await session.scalar(
        select(MatchingRequest)
        .where(MatchingRequest.id == request_id)
        .options(selectinload(MatchingRequest.availability))
        .execution_options(populate_existing=True)
    )


"""no locks"""


async def load_candidates(
    session: AsyncSession, anchor: MatchingProfile, *, limit: int
) -> list[MatchingRequest]:
    """Load a bounded, unlocked set of potential partners with availability.

    Args:
        session: Session used for request discovery and separate slot loads.
        anchor: Snapshot supplying the exact course key and both exclusions.
        limit: Maximum request rows before suppression and compatibility.

    Returns:
        Searching requests with the same course key, different request and
        user IDs, and no active participation. Sort by oldest updated_at,
        breaking ties by lowest request UUID. The list may be empty.
        selectinload fetches slots for the selected rows without requiring
        slot order. No later query fills places lost to filtering in Python.
    """
    result = await session.scalars(
        select(MatchingRequest)
        .where(
            MatchingRequest.status == MatchingStatus.SEARCHING.value,
            MatchingRequest.course_key == anchor.course_key,
            MatchingRequest.id != anchor.request_id,
            MatchingRequest.user_id != anchor.user_id,
            _no_active_participation(),
        )
        .order_by(MatchingRequest.updated_at, MatchingRequest.id)
        .limit(limit)
        .options(selectinload(MatchingRequest.availability))
        .execution_options(populate_existing=True)
    )
    return list(result)


"""Requests this request must not be re-proposed to.
    suppressed while there is a historical declined / expired /cancelled / completed proposal between them and both versions same preference versions.
    Stop and resume  => do not reset this history.
    """


async def suppressed_partner_ids(
    session: AsyncSession, request_id: UUID, preference_version: int
) -> set[UUID]:
    """Find previous partners excluded for this pair of preference versions.

    Join two distinct request participations in the same declined, expired,
    cancelled or completed proposal. Match the first snapshot to the supplied
    request ID and version and the other to its request's current version.
    Neither decision nor active flag restricts this history query.

    Lifecycle submissions start at version one and increment on a changed
    preference snapshot, including a changed display course even if its key
    stays equal. Stopping, resuming or resubmitting unchanged preferences
    leaves the version intact. A change on either side invalidates that
    version pair's suppression.

    Returns:
        Distinct partner request IDs across all matching history, without
        a candidate limit or time cutoff. The engine repeats this unlocked
        query while holding the two selected request locks.
    """
    mine = aliased(MatchProposalParticipant)
    other = aliased(MatchProposalParticipant)
    other_request = aliased(MatchingRequest)
    result = await session.scalars(
        select(other.request_id)
        .select_from(mine)
        .join(MatchProposal, MatchProposal.id == mine.proposal_id)
        .join(
            other,
            (other.proposal_id == mine.proposal_id)
            & (other.request_id != mine.request_id),
        )
        .join(other_request, other_request.id == other.request_id)
        .where(
            mine.request_id == request_id,
            mine.preference_version == preference_version,
            other.preference_version == other_request.preference_version,
            MatchProposal.status.in_(SUPPRESSING_STATUSES),
        )
    )
    return set(result)


async def searching_request_ids(session: AsyncSession, *, limit: int) -> list[UUID]:
    """Discover up to limit searching IDs by oldest update, then lowest ID.

    The worker scans from the beginning each cycle. This unlocked query
    checks status alone, so even an actively participating request can
    occupy a position if its stored status is inconsistent.
    """
    result = await session.scalars(
        select(MatchingRequest.id)
        .where(MatchingRequest.status == MatchingStatus.SEARCHING.value)
        .order_by(MatchingRequest.updated_at, MatchingRequest.id)
        .limit(limit)
    )
    return list(result)


async def due_proposal_ids(session: AsyncSession, now, *, limit: int) -> list[UUID]:
    """Find up to limit pending proposal IDs with expires_at <= now.

    Order by earliest expiry then lowest proposal ID. This unlocked scan
    can include incomplete proposals. Reconciliation rechecks under lock
    and gives cancellation for missing participants priority over expiry.
    """
    result = await session.scalars(
        select(MatchProposal.id)
        .where(
            MatchProposal.status == ProposalStatus.PENDING.value,
            MatchProposal.expires_at <= now,
        )
        .order_by(MatchProposal.expires_at, MatchProposal.id)
        .limit(limit)
    )
    return list(result)


async def incomplete_proposal_ids(session: AsyncSession, *, limit: int) -> list[UUID]:
    """Find pending proposals with fewer than two participant rows.

    Count all rows per proposal, including inactive ones. Return up to
    limit IDs by earliest creation then lowest UUID. The unlocked scan
    includes zero participants and does not flag excess participants.
    """
    participant_count = (
        select(func.count())
        .select_from(MatchProposalParticipant)
        .where(MatchProposalParticipant.proposal_id == MatchProposal.id)
        .correlate(MatchProposal)
        .scalar_subquery()
    )
    result = await session.scalars(
        select(MatchProposal.id)
        .where(
            MatchProposal.status == ProposalStatus.PENDING.value,
            participant_count < 2,
        )
        .order_by(MatchProposal.created_at, MatchProposal.id)
        .limit(limit)
    )
    return list(result)


async def orphaned_pending_request_ids(
    session: AsyncSession, *, limit: int
) -> list[UUID]:
    """Find proposal_pending requests with no active participation.

    Return up to limit request IDs in ascending order, regardless of
    inactive history. Repair locks each request and repeats both checks
    before restoring searching status.
    """
    result = await session.scalars(
        select(MatchingRequest.id)
        .where(
            MatchingRequest.status == MatchingStatus.PROPOSAL_PENDING.value,
            _no_active_participation(),
        )
        .order_by(MatchingRequest.id)
        .limit(limit)
    )
    return list(result)


async def lock_requests(
    session: AsyncSession, request_ids
) -> dict[UUID, MatchingRequest]:
    """Lock existing request rows for update in ascending UUID order.

    The engine and lifecycle use the same order even when they discover
    a pair from opposite sides. Locks can wait for competing transactions
    and last until transaction end. No availability rows are selected.

    Returns:
        Refreshed requests keyed by ID, regardless of status. Duplicate
        inputs collapse, absent IDs are omitted and empty input returns
        an empty mapping without a query. Callers check completeness.
    """
    ids = sorted(set(request_ids), key=lambda value: value.int)
    if not ids:
        return {}
    result = await session.scalars(
        select(MatchingRequest)
        .where(MatchingRequest.id.in_(ids))
        .order_by(MatchingRequest.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    return {row.id: row for row in result}


async def lock_proposal(
    session: AsyncSession, proposal_id: UUID
) -> MatchProposal | None:
    """Lock and refresh one proposal in any status, or return None.

    Graph acquisition takes this lock after request locks and before
    locking participants. It leaves the participant collection unloaded.
    """
    return await session.scalar(
        select(MatchProposal)
        .where(MatchProposal.id == proposal_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )


async def lock_participants(
    session: AsyncSession, proposal_id: UUID
) -> list[MatchProposalParticipant]:
    """Lock all surviving rows for a proposal by ascending request ID.

    Return refreshed active and inactive participants, possibly an empty
    list. Graph acquisition already holds the proposal lock at this point.
    """
    result = await session.scalars(
        select(MatchProposalParticipant)
        .where(MatchProposalParticipant.proposal_id == proposal_id)
        .order_by(MatchProposalParticipant.request_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    return list(result)


@dataclass
class ProposalGraph:
    """Hold separately queried rows for a transition in the current transaction.

    Participants are ordered by request ID and requests are keyed by that
    same ID. A graph may be incomplete after a cascade. The caller checks
    state, membership and decision eligibility while locks are held.
    """

    proposal: MatchProposal
    participants: list[MatchProposalParticipant]
    requests: dict[UUID, MatchingRequest]

    def participant(self, request_id: UUID) -> MatchProposalParticipant | None:
        """Find a participant by request ID regardless of activity, or return None."""
        for participant in self.participants:
            if participant.request_id == request_id:
                return participant
        return None

    def others(self, request_id: UUID) -> list[MatchProposalParticipant]:
        """Exclude the given request ID, preserving participant order."""
        return [p for p in self.participants if p.request_id != request_id]


"""Lock requests -> proposal -> participants and verify the participant set.

    Returns None if the proposal no longer exists. Raises ``StaleDiscovery`` if
    the participant set changed between discovery and locking.
"""


async def lock_proposal_graph(
    session: AsyncSession, proposal_id: UUID, discovered_request_ids: list[UUID]
) -> ProposalGraph | None:
    """Lock a discovered proposal and verify the participating request set.

    Acquire request rows in UUID order, the proposal, then participant rows
    in request ID order. Compare both the actual participant IDs and the
    available request keys with the distinct IDs discovered before locking.
    This checks membership only. A matching set of zero or one is valid
    input for reconciliation.

    Args:
        session: Caller's transaction, which retains locks even on a missing
            proposal until the transaction ends.
        proposal_id: Proposal whose state the caller intends to recheck.
        discovered_request_ids: All participant request IDs from discovery.

    Returns:
        The locked rows, or None if the proposal no longer exists.

    Raises:
        StaleDiscovery: If the locked participant IDs differ from discovery
            or a discovered request is missing for an existing proposal.
            The transaction helper rolls back before retrying discovery.
    """
    requests = await lock_requests(session, discovered_request_ids)
    proposal = await lock_proposal(session, proposal_id)
    if proposal is None:
        return None
    participants = await lock_participants(session, proposal_id)
    locked_ids = sorted((p.request_id for p in participants), key=lambda v: v.int)
    expected = sorted(set(discovered_request_ids), key=lambda v: v.int)
    if locked_ids != expected or set(requests) != set(expected):
        raise StaleDiscovery
    return ProposalGraph(proposal, participants, requests)


def to_profile(request: MatchingRequest) -> MatchingProfile:
    """Copy a loaded request into an immutable snapshot for compatibility.

    The caller must load availability explicitly. Convert arrays to sets
    and slots to whole-second windows, leaving merging to the evaluator.
    Use the stored course key and campuses as supplied. Status and active
    participation remain separate checks in the engine.
    """
    return MatchingProfile(
        request_id=request.id,
        user_id=request.user_id,
        course=request.course,
        course_key=request.course_key,
        study_objectives=frozenset(request.study_objectives),
        academic_ambition=request.academic_ambition,
        collaboration_preference=request.collaboration_preference,
        meeting_formats=frozenset(request.meeting_formats),
        campuses=frozenset(request.campuses),
        min_capacity=request.min_capacity,
        max_capacity=request.max_capacity,
        min_session_duration=request.min_session_duration,
        max_session_duration=request.max_session_duration,
        availability=tuple(
            window(slot.weekday, slot.available_from, slot.available_until)
            for slot in request.availability
        ),
        preference_version=request.preference_version,
        created_at=request.created_at,
        updated_at=request.updated_at,
    )
