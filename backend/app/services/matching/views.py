from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.matching_errors import ProposalNotFoundError
from app.enums.matching import MatchingStatus
from app.models.matching import MatchingRequest
from app.models.profile import Profile
from app.schemas.group import StudyGroupCreate
from app.schemas.matching import (
    MatchingAvailabilitySlot as SlotSchema,
    MatchingRequestUpsert,
    MatchingStateResponse,
    MatchProposalResponse,
)
from app.services.matching import repository as repo

FALLBACK_DISPLAY_NAME = "ConnectTUM student"


def inactive_state() -> MatchingStateResponse:
    return MatchingStateResponse(status=MatchingStatus.INACTIVE)


async def stored_preferences(
    session: AsyncSession, request: MatchingRequest
) -> MatchingRequestUpsert:
    slots = await repo.load_slots(session, request.id)
    return MatchingRequestUpsert(
        course=request.course,
        study_objectives=list(request.study_objectives),
        academic_ambition=request.academic_ambition,
        collaboration_preference=request.collaboration_preference,
        min_capacity=request.min_capacity,
        max_capacity=request.max_capacity,
        min_session_duration=request.min_session_duration,
        max_session_duration=request.max_session_duration,
        availability=[
            SlotSchema(
                weekday=slot.weekday,
                available_from=slot.available_from,
                available_until=slot.available_until,
            )
            for slot in slots
        ],
        meeting_formats=list(request.meeting_formats),
        campuses=list(request.campuses),
    )


async def build_state(
    session: AsyncSession, request: MatchingRequest | None
) -> MatchingStateResponse:
    if request is None:
        return inactive_state()
    proposal_id = None
    if request.status == MatchingStatus.PROPOSAL_PENDING.value:
        participant = await repo.active_participation(session, request.id)
        proposal_id = participant.proposal_id if participant is not None else None
    return MatchingStateResponse(
        status=request.status,
        request_id=request.id,
        preferences=await stored_preferences(session, request),
        proposal_id=proposal_id,
        updated_at=request.updated_at,
    )


def format_display_name(first_name: str | None, last_name: str | None) -> str:
    """First name plus last-name initial ("Anna M."). No email, no full name."""
    first = (first_name or "").strip()
    last = (last_name or "").strip()
    if first and last:
        return f"{first} {last[0]}."
    return first or FALLBACK_DISPLAY_NAME


async def partner_display_name(session: AsyncSession, user_id: UUID) -> str:
    row = (
        await session.execute(
            select(Profile.first_name, Profile.last_name).where(Profile.id == user_id)
        )
    ).first()
    if row is None:
        return FALLBACK_DISPLAY_NAME
    return format_display_name(row.first_name, row.last_name)


async def build_proposal_response(
    session: AsyncSession, proposal_id: UUID, my_request_id: UUID
) -> MatchProposalResponse:
    proposal = await repo.get_proposal(session, proposal_id)
    if proposal is None:
        raise ProposalNotFoundError
    participants = await repo.list_participants(session, proposal_id)
    mine = next((p for p in participants if p.request_id == my_request_id), None)
    partner = next((p for p in participants if p.request_id != my_request_id), None)
    if mine is None or partner is None:
        raise ProposalNotFoundError
    partner_user_id = await session.scalar(
        select(MatchingRequest.user_id).where(MatchingRequest.id == partner.request_id)
    )
    if partner_user_id is None:
        raise ProposalNotFoundError
    return MatchProposalResponse(
        id=proposal.id,
        status=proposal.status,
        group=StudyGroupCreate.model_validate(proposal.group_spec),
        partner_display_name=await partner_display_name(session, partner_user_id),
        my_decision=mine.decision,
        partner_decision=partner.decision,
        created_at=proposal.created_at,
        expires_at=proposal.expires_at,
        group_id=proposal.group_id,
    )
