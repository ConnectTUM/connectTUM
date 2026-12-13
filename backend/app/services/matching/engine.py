from datetime import datetime, timedelta
from uuid import UUID, uuid4

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.matching_config import MatchingSettings, matching_settings
from app.enums.matching import MatchingStatus, ParticipantDecision, ProposalStatus
from app.enums.notification import NotificationKind
from app.models.matching import MatchProposal, MatchProposalParticipant
from app.services.matching import repository as repo
from app.services.matching.compatibility import rank_candidates
from app.services.matching.transactions import (
    RetriesExhausted,
    StaleDiscovery,
    run_unit_of_work,
    utc_now,
)
from app.services.notification import stage_notification

"""returns created proposal id or None"""


async def try_match(
    session: AsyncSession,
    anchor_request_id: UUID,
    *,
    now: datetime | None = None,
    settings: MatchingSettings = matching_settings,
) -> UUID | None:

    async def operation() -> UUID | None:
        current = now or utc_now()
        anchor_row = await repo.load_request_with_slots(session, anchor_request_id)
        if anchor_row is None or anchor_row.status != MatchingStatus.SEARCHING.value:
            return None
        if await repo.active_participation(session, anchor_row.id) is not None:
            return None
        anchor = repo.to_profile(anchor_row)

        candidates = [
            repo.to_profile(row)
            for row in await repo.load_candidates(
                session, anchor, limit=settings.candidate_limit
            )
        ]
        suppressed = await repo.suppressed_partner_ids(
            session, anchor.request_id, anchor.preference_version
        )
        ranked = rank_candidates(anchor, candidates, suppressed)
        if not ranked:
            await session.rollback()
            return None
        best = ranked[0]
        partner = best.candidate

        locked = await repo.lock_requests(
            session, [anchor.request_id, partner.request_id]
        )
        anchor_locked = locked.get(anchor.request_id)
        partner_locked = locked.get(partner.request_id)
        if (
            anchor_locked is None
            or anchor_locked.status != MatchingStatus.SEARCHING.value
            or anchor_locked.preference_version != anchor.preference_version
        ):
            await session.rollback()
            return None
        if (
            partner_locked is None
            or partner_locked.status != MatchingStatus.SEARCHING.value
            or partner_locked.preference_version != partner.preference_version
            or partner_locked.course_key != anchor_locked.course_key
        ):
            raise StaleDiscovery
        for request_id in (anchor.request_id, partner.request_id):
            if await repo.active_participation(session, request_id) is not None:
                raise StaleDiscovery
        if partner.request_id in await repo.suppressed_partner_ids(
            session, anchor.request_id, anchor_locked.preference_version
        ):
            raise StaleDiscovery

        proposal = MatchProposal(
            id=uuid4(),
            status=ProposalStatus.PENDING.value,
            group_spec=best.spec.model_dump(mode="json"),
            group_id=None,
            created_at=current,
            expires_at=current + timedelta(seconds=settings.proposal_ttl_seconds),
        )
        session.add(proposal)
        await session.flush()
        for request in sorted(locked.values(), key=lambda r: r.id.int):
            session.add(
                MatchProposalParticipant(
                    proposal_id=proposal.id,
                    request_id=request.id,
                    preference_version=request.preference_version,
                    decision=ParticipantDecision.PENDING.value,
                    decided_at=None,
                    active=True,
                )
            )
            request.status = MatchingStatus.PROPOSAL_PENDING.value
            request.updated_at = current
        await session.flush()
        for request in sorted(locked.values(), key=lambda r: r.id.int):
            await stage_notification(
                session,
                recipient_id=request.user_id,
                kind=NotificationKind.MATCH_PROPOSED,
                proposal_id=proposal.id,
                expires_at=proposal.expires_at,
                settings=settings,
            )
        await session.commit()
        return proposal.id

    try:
        return await run_unit_of_work(
            session, operation, attempts=settings.lock_retry_attempts
        )
    except RetriesExhausted:
        return None
