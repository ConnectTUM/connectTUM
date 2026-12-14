"""Apply proposal transitions to a graph locked by the lifecycle service.

The caller supplies the attempt's timestamp, verifies authority for user
actions and owns commit, rollback and retry. These helpers mutate ORM rows
and stage writes in that same transaction. Notification inserts deduplicate
by proposal, recipient and kind. A new notification can also stage delivery
work. Staging failures propagate to the caller before commit.

The database limits each request to one active participation and checks
status and decision codes. The engine creates two participants. Maintaining
the count, keeping request states aligned and verifying preference versions
are service responsibilities. Account deletion can cascade through a request
and remove a participant while leaving the proposal behind.
"""

from datetime import datetime
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.matching_config import MatchingSettings, matching_settings
from app.enums.matching import MatchingStatus, ParticipantDecision, ProposalStatus
from app.enums.notification import NotificationKind
from app.models.matching import MatchingRequest
from app.schemas.group import StudyGroupCreate
from app.services import group as group_service
from app.services.matching.repository import ProposalGraph
from app.services.notification import stage_notification


"""Expiry applies at ``now >= expires_at (server clock)"""


def is_due(graph: ProposalGraph, now: datetime) -> bool:
    """Return whether a pending proposal has reached its inclusive expiry boundary.

    Use the supplied time even if lock acquisition has since crossed the deadline.
    """
    return (
        graph.proposal.status == ProposalStatus.PENDING.value
        and now >= graph.proposal.expires_at
    )


"""A pending proposal that lost a participant"""


def is_incomplete(graph: ProposalGraph) -> bool:
    """Detect pending proposals with fewer than two surviving participant rows.

    Count all rows regardless of activity or decision. Excess participants
    do not trigger this repair.
    """
    return (
        graph.proposal.status == ProposalStatus.PENDING.value
        and len(graph.participants) < 2
    )


def needs_reconciliation(graph: ProposalGraph, now: datetime) -> bool:
    """Check for either reason to close a pending proposal before proceeding."""
    return is_incomplete(graph) or is_due(graph, now)


def _set_status(
    request: MatchingRequest, status: MatchingStatus, now: datetime
) -> None:
    """Assign the request state and update time without changing its version."""
    request.status = status.value
    request.updated_at = now


def _release(request: MatchingRequest, now: datetime) -> None:
    """Return a proposal_pending request to searching, preserving other states."""
    if request.status == MatchingStatus.PROPOSAL_PENDING.value:
        _set_status(request, MatchingStatus.SEARCHING, now)


def _close(graph: ProposalGraph, status: ProposalStatus) -> None:
    """Set the terminal status and deactivate all remaining participations.

    Keep decisions, timestamps and version snapshots for historical views
    and pair suppression. Each transition handles request states separately.
    """
    graph.proposal.status = status.value
    for participant in graph.participants:
        participant.active = False


async def apply_expiry(
    session: AsyncSession,
    graph: ProposalGraph,
    now: datetime,
    *,
    settings: MatchingSettings = matching_settings,
) -> None:
    """Expire a due proposal and stage notices for every remaining participant.

    Reconciliation has already ruled out an incomplete graph. Close the
    proposal and leave decisions intact. Of requests still proposal_pending,
    return acceptors to searching and suspend those without acceptance.
    Everyone receives a staged match_expired notice. Only newly suspended
    users also get matching_suspended. No group is formed.
    """
    _close(graph, ProposalStatus.EXPIRED)
    proposal_id = graph.proposal.id
    for participant in graph.participants:
        request = graph.requests[participant.request_id]
        responsive = participant.decision == ParticipantDecision.ACCEPTED.value
        suspended = False
        if request.status == MatchingStatus.PROPOSAL_PENDING.value:
            if responsive:
                _set_status(request, MatchingStatus.SEARCHING, now)
            else:
                _set_status(request, MatchingStatus.SUSPENDED, now)
                suspended = True
        await stage_notification(
            session,
            recipient_id=request.user_id,
            kind=NotificationKind.MATCH_EXPIRED,
            proposal_id=proposal_id,
            settings=settings,
        )
        if suspended:
            await stage_notification(
                session,
                recipient_id=request.user_id,
                kind=NotificationKind.MATCHING_SUSPENDED,
                proposal_id=proposal_id,
                settings=settings,
            )


async def apply_cancel(
    session: AsyncSession,
    graph: ProposalGraph,
    now: datetime,
    *,
    actor_request_id: UUID | None,
    settings: MatchingSettings = matching_settings,
) -> None:
    """Cancel a proposal on an edit, stop or loss of participants.

    Deactivate everyone without altering recorded decisions. Release each
    non-actor request still in proposal_pending and stage match_cancelled
    for every non-actor. No group is created.

    Args:
        session: Transaction shared with the caller's request mutation or repair.
        graph: Locked proposal and surviving request and participant rows.
        now: Attempt time for released requests.
        actor_request_id: Editing or stopping request whose next status the
            caller sets. Use None for incomplete proposals to process every
            survivor, including one who already accepted.
        settings: Controls optional delivery staging for new notices.
    """
    _close(graph, ProposalStatus.CANCELLED)
    for participant in graph.participants:
        if participant.request_id == actor_request_id:
            continue
        request = graph.requests[participant.request_id]
        _release(request, now)
        await stage_notification(
            session,
            recipient_id=request.user_id,
            kind=NotificationKind.MATCH_CANCELLED,
            proposal_id=graph.proposal.id,
            settings=settings,
        )


"""proposal declined, both participants searching"""


async def apply_decline(
    session: AsyncSession,
    graph: ProposalGraph,
    decliner_request_id: UUID,
    now: datetime,
    *,
    settings: MatchingSettings = matching_settings,
) -> None:
    """Record an authorized pending decision as declined and close the proposal.

    The lifecycle has checked the actor, deadline, activity, request states
    and versions under lock. Timestamp the decline, retain any earlier
    acceptance, release both pending requests and stage match_declined
    only for the other participant. The unchanged versions allow this
    history to suppress a repeat pairing.
    """
    me = graph.participant(decliner_request_id)
    assert me is not None
    me.decision = ParticipantDecision.DECLINED.value
    me.decided_at = now
    _close(graph, ProposalStatus.DECLINED)
    for participant in graph.participants:
        request = graph.requests[participant.request_id]
        _release(request, now)
        if participant.request_id != decliner_request_id:
            await stage_notification(
                session,
                recipient_id=request.user_id,
                kind=NotificationKind.MATCH_DECLINED,
                proposal_id=graph.proposal.id,
                settings=settings,
            )


"""Records acceptance,forms group

    Returns true if group was created
    stage_study_group, never create_study_group  which commits
    no creator
    """


async def apply_acceptance(
    session: AsyncSession,
    graph: ProposalGraph,
    accepter_request_id: UUID,
    now: datetime,
    *,
    settings: MatchingSettings = matching_settings,
) -> bool:
    """Record an authorized acceptance and stage a group on mutual consent.

    The lifecycle checks the pending decision and graph before entry.
    Timestamp the acceptance. While any participant has yet to accept,
    leave the proposal open, both requests pending and participations
    active. This first acceptance stages no notification.

    When all accept, revalidate the stored specification and stage a study
    group with every participant as an initial member and no designated
    creator. The group helper flushes the group and adds memberships without
    committing. Link the group, close the proposal, complete the requests and
    stage match_completed for each user with the result ID. Deleting the
    group later clears the foreign key and keeps the proposal history.

    Returns:
        True if group creation was staged, False if consent is outstanding.
        The lifecycle commits the decision in either case. Validation,
        group or notification failures propagate for transaction rollback.
    """
    me = graph.participant(accepter_request_id)
    assert me is not None
    me.decision = ParticipantDecision.ACCEPTED.value
    me.decided_at = now
    if any(
        participant.decision != ParticipantDecision.ACCEPTED.value
        for participant in graph.participants
    ):
        return False

    spec = StudyGroupCreate.model_validate(graph.proposal.group_spec)
    member_ids = [graph.requests[p.request_id].user_id for p in graph.participants]
    group = await group_service.stage_study_group(
        session, spec, member_ids, created_by=None
    )
    _close(graph, ProposalStatus.COMPLETED)
    graph.proposal.group_id = group.id
    for participant in graph.participants:
        request = graph.requests[participant.request_id]
        _set_status(request, MatchingStatus.COMPLETED, now)
        await stage_notification(
            session,
            recipient_id=request.user_id,
            kind=NotificationKind.MATCH_COMPLETED,
            proposal_id=graph.proposal.id,
            group_id=group.id,
            settings=settings,
        )
    return True


async def apply_reconciliation(
    session: AsyncSession,
    graph: ProposalGraph,
    now: datetime,
    *,
    settings: MatchingSettings = matching_settings,
) -> bool:
    """Cancel an incomplete pending proposal before considering expiry.

    If both conditions hold, cancellation releases the survivors without
    suspending them for missing a deadline. Otherwise expire a due proposal.
    Closed proposals and complete pending proposals before expiry are left
    unchanged.

    Returns:
        True if a transition was staged for the caller to commit, else False.
    """
    if is_incomplete(graph):
        await apply_cancel(
            session, graph, now, actor_request_id=None, settings=settings
        )
        return True
    if is_due(graph, now):
        await apply_expiry(session, graph, now, settings=settings)
        return True
    return False
