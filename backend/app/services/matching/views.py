"""Assemble caller-relative matching responses from stored rows.

Lifecycle resolves authorization and any required reconciliation before
calling these helpers. The views add no locks or commits. Separate reads
can observe concurrent changes, and response validation can fail after a
mutation has already committed.
"""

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
    """Represent no saved request with inactive status and all other fields null."""
    return MatchingStateResponse(status=MatchingStatus.INACTIVE)


async def stored_preferences(
    session: AsyncSession, request: MatchingRequest
) -> MatchingRequestUpsert:
    """Reconstruct the validated submission shape for any saved request.

    Read the original weekly slots in weekday, start and end order. Return
    stored objective and format lists, normalized campuses and the display
    course. Omit internal comparison keys, version and proposal choices.
    Invalid persisted values can fail schema validation here.
    """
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
    """Return the current request and any visible active proposal ID.

    A stopped request still exposes its ID, retained preferences and last
    update, unlike a user who has never submitted preferences. Only a
    proposal_pending request triggers an active participation lookup.
    A missing active row yields a null proposal ID, as do all other states.
    Completed requests therefore carry no link to their historical proposal.
    """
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
    """Trim profile names and show the given name plus a surname initial.

    Use the given name alone if the surname is blank. A missing or blank
    given name yields the generic label even when a surname is available.
    """
    first = (first_name or "").strip()
    last = (last_name or "").strip()
    if first and last:
        return f"{first} {last[0]}."
    return first or FALLBACK_DISPLAY_NAME


async def partner_display_name(session: AsyncSession, user_id: UUID) -> str:
    """Read the partner's current profile names or use the fallback label.

    The name can change between readings of the same historical proposal.
    """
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
    """Resolve both sides of a proposal for a previously authorized request.

    Load participants including inactive history. Identify the caller by
    request ID and use the first other row in request ID order as partner.
    The engine normally creates exactly two. Decisions are relative to the
    caller and can remain pending after closure.

    Returns:
        The revalidated stored group specification, current partner label,
        decisions, status and proposal timestamps. The result group ID is
        null before group creation and can become null again after deletion.

    Raises:
        ProposalNotFoundError: If the proposal, caller participation, partner
            participation or partner request is missing. A missing profile
            alone uses the fallback label.
        ValidationError: If the stored specification or response fails
            Pydantic validation.
    """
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
