from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.onboarding import require_complete_profile
from app.db.session import get_db
from app.enums.matching import ParticipantDecision
from app.models.user import User
from app.schemas.matching import (
    MatchingRequestUpsert,
    MatchingStateResponse,
    MatchProposalResponse,
)
from app.services.matching import lifecycle
from app.services.matching.worker import wake_matching_worker

router = APIRouter(prefix="/matching", tags=["Matching"])

CurrentUser = Annotated[User, Depends(require_complete_profile)]
DbSession = Annotated[AsyncSession, Depends(get_db)]


@router.get("/me", response_model=MatchingStateResponse)
async def get_matching_state(
    current_user: CurrentUser, session: DbSession
) -> MatchingStateResponse:
    user_id = current_user.id
    return await lifecycle.get_matching_state(session, user_id)


@router.put("/me", response_model=MatchingStateResponse)
async def upsert_matching_request(
    payload: MatchingRequestUpsert, current_user: CurrentUser, session: DbSession
) -> MatchingStateResponse:
    user_id = current_user.id
    state = await lifecycle.upsert_matching_request(session, user_id, payload)
    wake_matching_worker()
    return state


@router.delete("/me", response_model=MatchingStateResponse)
async def stop_matching(
    current_user: CurrentUser, session: DbSession
) -> MatchingStateResponse:
    user_id = current_user.id
    state = await lifecycle.stop_matching(session, user_id)
    wake_matching_worker()
    return state


@router.post("/me/resume", response_model=MatchingStateResponse)
async def resume_matching(
    current_user: CurrentUser, session: DbSession
) -> MatchingStateResponse:
    user_id = current_user.id
    state = await lifecycle.resume_matching(session, user_id)
    wake_matching_worker()
    return state


@router.get("/proposals/{proposal_id}", response_model=MatchProposalResponse)
async def get_proposal(
    proposal_id: UUID, current_user: CurrentUser, session: DbSession
) -> MatchProposalResponse:
    user_id = current_user.id
    return await lifecycle.get_proposal(session, user_id, proposal_id)


@router.post("/proposals/{proposal_id}/accept", response_model=MatchProposalResponse)
async def accept_proposal(
    proposal_id: UUID, current_user: CurrentUser, session: DbSession
) -> MatchProposalResponse:
    user_id = current_user.id
    return await lifecycle.decide_proposal(
        session, user_id, proposal_id, ParticipantDecision.ACCEPTED
    )


@router.post("/proposals/{proposal_id}/decline", response_model=MatchProposalResponse)
async def decline_proposal(
    proposal_id: UUID, current_user: CurrentUser, session: DbSession
) -> MatchProposalResponse:
    user_id = current_user.id
    proposal = await lifecycle.decide_proposal(
        session, user_id, proposal_id, ParticipantDecision.DECLINED
    )
    wake_matching_worker()
    return proposal
