"""Propose one partner for a searching request from a bounded candidate set.

The worker scans up to batch_size searching IDs (default 50) in ascending
updated_at and request ID order. It processes each in a fresh session.
Each attempt independently considers at most candidate_limit other requests
(default 500), ordered the same way before suppression and compatibility.

Only the first ranked pair proceeds to locking. Unsuccessful searches leave
timestamps unchanged, so the same requests can occupy both limits repeatedly.
A compatible partner may never be considered. This local choice provides
neither a maximum wait time nor an allocation across the whole population.
"""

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
    """Commit a pending proposal if the selected pair remains eligible.

    The anchor must exist, be searching and have no active participation.
    After ranking, lock both requests and require both to remain searching
    with their original preference versions and matching course keys.
    Recheck active participation for each and suppression for the pair.

    The operation owns its commit. run_unit_of_work rolls back and restarts
    discovery on the same session for StaleDiscovery, any SQLAlchemy
    IntegrityError or database errors with SQLSTATE 40001 (serialization)
    or 40P01 (deadlock). lock_retry_attempts counts total attempts (default
    three). Other ordinary exceptions trigger rollback and propagate.

    Args:
        session: Dedicated session for the entire operation, including retries.
            Commit and rollback affect all work in this session. The worker's
            factory keeps attributes available after commit.
        anchor_request_id: Previously discovered request ID to check again.
        now: Optional fixed creation instant across attempts. Otherwise each
            attempt samples UTC before discovery, so time spent waiting for
            locks counts against the configured proposal lifetime.
        settings: Candidate limit, attempt budget, proposal lifetime and
            notification delivery settings.

    Returns:
        The committed proposal ID, or None for an ineligible anchor, no
        ranked partner, a missing or changed anchor at lock time, or
        exhausted attempts. An empty ranking and a failed anchor status
        or version check under lock cause an explicit rollback.
        Exhaustion can also hide a persistent integrity violation.
    """

    async def operation() -> UUID | None:
        """Rebuild snapshots on every attempt and lock only the winning pair."""
        current = now or utc_now()
        # Discovery takes no row locks. These early exits leave the read
        # transaction for the caller to close, as the worker does on exit.
        anchor_row = await repo.load_request_with_slots(session, anchor_request_id)
        if anchor_row is None or anchor_row.status != MatchingStatus.SEARCHING.value:
            return None
        if await repo.active_participation(session, anchor_row.id) is not None:
            return None
        anchor = repo.to_profile(anchor_row)

        # The SQL limit applies before history and preference checks.
        # An empty ranking ends this search without fetching another page.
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

        # Lock both requests in UUID order. Reuse the validated spec on
        # the assumption that all preference and slot edits advance the
        # request version. The engine skips slot locks and reranking.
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
        # A stale partner or a new exclusion triggers a fresh search
        # within the attempt budget. The remaining ranking is discarded.
        if (
            partner_locked is None
            or partner_locked.status != MatchingStatus.SEARCHING.value
            or partner_locked.preference_version != partner.preference_version
            or partner_locked.course_key != anchor_locked.course_key
        ):
            raise StaleDiscovery
        # Repeat these reads while holding both request locks. PostgreSQL's
        # partial unique index on active participation also rejects a second
        # active row for either request, even if a writer races these checks.
        for request_id in (anchor.request_id, partner.request_id):
            if await repo.active_participation(session, request_id) is not None:
                raise StaleDiscovery
        if partner.request_id in await repo.suppressed_partner_ids(
            session, anchor.request_id, anchor_locked.preference_version
        ):
            raise StaleDiscovery

        # Store the specification as JSON with no group ID. The deadline
        # is fixed at creation plus proposal_ttl_seconds (default 24 hours).
        # Mutual acceptance later stages the group and memberships.
        proposal = MatchProposal(
            id=uuid4(),
            status=ProposalStatus.PENDING.value,
            group_spec=best.spec.model_dump(mode="json"),
            group_id=None,
            created_at=current,
            expires_at=current + timedelta(seconds=settings.proposal_ttl_seconds),
        )
        # Flush the parent before inserting its two active participants.
        # Each captures the locked version with a pending decision and
        # no decision time. Both requests enter proposal_pending together.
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
            # Deduplicate by proposal, recipient and kind. A new in-app
            # record can stage enabled deliveries for configured senders.
            # All writes share the commit below. No message is sent here.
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
