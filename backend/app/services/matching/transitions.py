"""proposal lifecycle transitions (expiry, cancellation, acceptance, decline) and reconciliation."""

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
    return (
        graph.proposal.status == ProposalStatus.PENDING.value
        and now >= graph.proposal.expires_at
    )


"""A pending proposal that lost a participant"""


def is_incomplete(graph: ProposalGraph) -> bool:
    return (
        graph.proposal.status == ProposalStatus.PENDING.value
        and len(graph.participants) < 2
    )


def needs_reconciliation(graph: ProposalGraph, now: datetime) -> bool:
    return is_incomplete(graph) or is_due(graph, now)


def _set_status(
    request: MatchingRequest, status: MatchingStatus, now: datetime
) -> None:
    request.status = status.value
    request.updated_at = now


def _release(request: MatchingRequest, now: datetime) -> None:
    if request.status == MatchingStatus.PROPOSAL_PENDING.value:
        _set_status(request, MatchingStatus.SEARCHING, now)


def _close(graph: ProposalGraph, status: ProposalStatus) -> None:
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
    """Incomplete -> cancel and release survivors; due -> expire. Else no-op.

    An incomplete proposal can never complete, so cancellation takes
    precedence over expiry when both apply.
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
