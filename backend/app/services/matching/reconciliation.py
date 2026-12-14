"""Process individual repair candidates discovered by the matching worker.

Scan results can be stale by the time an item gets its own session.
Proposal repair uses the same lifecycle path as API reads. Repair of a
request with no active participation has no proposal graph to lock.
"""

from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.matching_config import MatchingSettings, matching_settings
from app.enums.matching import MatchingStatus
from app.services.matching import repository as repo
from app.services.matching.lifecycle import reconcile_proposal
from app.services.matching.transactions import (
    RetriesExhausted,
    StaleDiscovery,
    run_unit_of_work,
    utc_now,
)


async def reconcile_proposal_unit(
    session: AsyncSession,
    proposal_id: UUID,
    *,
    settings: MatchingSettings = matching_settings,
) -> bool:
    """Recheck a proposal ID discovered as incomplete or due.

    Lifecycle rediscovers participants, checks under locks when necessary
    and commits a cancellation or expiry with its notifications. Return
    True only for a change. Exhaustion of the lifecycle budget raises a
    matching conflict, which the worker handles as an item failure.
    """
    return await reconcile_proposal(session, proposal_id, settings=settings)


async def repair_orphaned_request(
    session: AsyncSession,
    request_id: UUID,
    *,
    settings: MatchingSettings = matching_settings,
) -> bool:
    """Restore a stranded proposal_pending request to searching.

    Lock the request by ID, then check its status and look again for any
    active participation, regardless of proposal status. If still orphaned,
    set updated_at from the clock after these checks and commit. Preferences,
    version and history remain intact. This path stages no notification.

    Returns:
        True after committing the repair. A missing row, changed status or
        active participation causes an explicit rollback and False. Exhaustion
        of lock_retry_attempts (three total attempts by default) also yields
        False. Other failures propagate to the worker.
    """

    async def operation() -> bool:
        """Repeat the lock and both eligibility checks for this attempt."""
        locked = await repo.lock_requests(session, [request_id])
        request = locked.get(request_id)
        if request is None or request.status != MatchingStatus.PROPOSAL_PENDING.value:
            await session.rollback()
            return False
        if await repo.active_participation(session, request_id) is not None:
            await session.rollback()
            return False
        request.status = MatchingStatus.SEARCHING.value
        request.updated_at = utc_now()
        await session.commit()
        return True

    try:
        return await run_unit_of_work(
            session, operation, attempts=settings.lock_retry_attempts
        )
    except (RetriesExhausted, StaleDiscovery):
        return False
