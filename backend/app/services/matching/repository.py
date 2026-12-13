"""all queries"""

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
    return await session.scalar(
        select(MatchingRequest)
        .where(MatchingRequest.user_id == user_id)
        .execution_options(populate_existing=True)
    )


async def request_id_for_user(session: AsyncSession, user_id: UUID) -> UUID | None:
    return await session.scalar(
        select(MatchingRequest.id).where(MatchingRequest.user_id == user_id)
    )


async def load_slots(
    session: AsyncSession, request_id: UUID
) -> list[MatchingAvailabilitySlot]:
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
    result = await session.scalars(
        select(MatchProposalParticipant.request_id)
        .where(MatchProposalParticipant.proposal_id == proposal_id)
        .order_by(MatchProposalParticipant.request_id)
    )
    return list(result)


async def get_participant(
    session: AsyncSession, proposal_id: UUID, request_id: UUID
) -> MatchProposalParticipant | None:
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
    return await session.scalar(
        select(MatchProposal)
        .where(MatchProposal.id == proposal_id)
        .execution_options(populate_existing=True)
    )


async def list_participants(
    session: AsyncSession, proposal_id: UUID
) -> list[MatchProposalParticipant]:
    result = await session.scalars(
        select(MatchProposalParticipant)
        .where(MatchProposalParticipant.proposal_id == proposal_id)
        .order_by(MatchProposalParticipant.request_id)
        .execution_options(populate_existing=True)
    )
    return list(result)


def _no_active_participation():
    return ~exists().where(
        MatchProposalParticipant.request_id == MatchingRequest.id,
        MatchProposalParticipant.active.is_(True),
    )


async def load_request_with_slots(
    session: AsyncSession, request_id: UUID
) -> MatchingRequest | None:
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
    result = await session.scalars(
        select(MatchingRequest.id)
        .where(MatchingRequest.status == MatchingStatus.SEARCHING.value)
        .order_by(MatchingRequest.updated_at, MatchingRequest.id)
        .limit(limit)
    )
    return list(result)


async def due_proposal_ids(session: AsyncSession, now, *, limit: int) -> list[UUID]:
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
    return await session.scalar(
        select(MatchProposal)
        .where(MatchProposal.id == proposal_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )


async def lock_participants(
    session: AsyncSession, proposal_id: UUID
) -> list[MatchProposalParticipant]:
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
    proposal: MatchProposal
    participants: list[MatchProposalParticipant]
    requests: dict[UUID, MatchingRequest]

    def participant(self, request_id: UUID) -> MatchProposalParticipant | None:
        for participant in self.participants:
            if participant.request_id == request_id:
                return participant
        return None

    def others(self, request_id: UUID) -> list[MatchProposalParticipant]:
        return [p for p in self.participants if p.request_id != request_id]


"""Lock requests -> proposal -> participants and verify the participant set.

    Returns None if the proposal no longer exists. Raises ``StaleDiscovery`` if
    the participant set changed between discovery and locking.
"""


async def lock_proposal_graph(
    session: AsyncSession, proposal_id: UUID, discovered_request_ids: list[UUID]
) -> ProposalGraph | None:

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
    """Snapshot a request whose ``availability`` was eagerly loaded."""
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
