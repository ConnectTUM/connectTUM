"""Expose the authenticated user's partner search and proposal decisions.

The router is mounted under /api/v1/matching. Authentication resolves the
bearer identity and checks local account restrictions. Non-administrators
also need a complete profile or receive HTTP 403. Administrators bypass
only the profile requirement. Proposal access still requires participation.

Lifecycle owns transaction boundaries and can commit reconciliation during
reads or before an error. Missing or inaccessible proposals use HTTP 404,
matching conflicts use HTTP 409 with detail.code and detail.message, and
invalid request fields use HTTP 422. A successful wake call only signals
a local worker if one is registered. It does not await partner selection.
"""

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

# Dependencies share the request session. Capture the user's UUID before
# lifecycle calls because retry rollback can expire the ORM account.
CurrentUser = Annotated[User, Depends(require_complete_profile)]
DbSession = Annotated[AsyncSession, Depends(get_db)]


# Read retained preferences or the initial inactive state. A pending
# proposal can be cancelled or expired here without a worker signal.
@router.get("/me", response_model=MatchingStateResponse)
async def get_matching_state(
    current_user: CurrentUser, session: DbSession
) -> MatchingStateResponse:
    user_id = current_user.id
    return await lifecycle.get_matching_state(session, user_id)


# Accept a complete preference submission. Ownership and status come
# from the server. An edit can cancel a pending proposal. Signal after
# the service returns, including an unchanged active submission.
@router.put("/me", response_model=MatchingStateResponse)
async def upsert_matching_request(
    payload: MatchingRequestUpsert, current_user: CurrentUser, session: DbSession
) -> MatchingStateResponse:
    user_id = current_user.id
    state = await lifecycle.upsert_matching_request(session, user_id, payload)
    wake_matching_worker()
    return state


# Stop the search, retaining the request and its version. Cancellation
# can release a partner. A repeated stop also signals the worker.
@router.delete("/me", response_model=MatchingStateResponse)
async def stop_matching(
    current_user: CurrentUser, session: DbSession
) -> MatchingStateResponse:
    user_id = current_user.id
    state = await lifecycle.stop_matching(session, user_id)
    wake_matching_worker()
    return state


# After reconciliation, resume suspended matching or return searching state.
# Other states and absent requests yield matching_not_resumable (409).
# Only a successful service return reaches the wake call.
@router.post("/me/resume", response_model=MatchingStateResponse)
async def resume_matching(
    current_user: CurrentUser, session: DbSession
) -> MatchingStateResponse:
    user_id = current_user.id
    state = await lifecycle.resume_matching(session, user_id)
    wake_matching_worker()
    return state


# Check participation before reconciliation. Closed proposals remain
# visible while both sides can be resolved. A missing partner can lead
# to a committed cancellation followed by a 404. This read never signals.
@router.get("/proposals/{proposal_id}", response_model=MatchProposalResponse)
async def get_proposal(
    proposal_id: UUID, current_user: CurrentUser, session: DbSession
) -> MatchProposalResponse:
    user_id = current_user.id
    return await lifecycle.get_proposal(session, user_id, proposal_id)


# Record consent or replay it. Mutual consent can create the group in
# this call. Acceptance does not wake the worker.
@router.post("/proposals/{proposal_id}/accept", response_model=MatchProposalResponse)
async def accept_proposal(
    proposal_id: UUID, current_user: CurrentUser, session: DbSession
) -> MatchProposalResponse:
    user_id = current_user.id
    return await lifecycle.decide_proposal(
        session, user_id, proposal_id, ParticipantDecision.ACCEPTED
    )


# A new decline releases pending requests and notifies the partner.
# Signal after successful decline or replay. Exceptions skip the signal.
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
