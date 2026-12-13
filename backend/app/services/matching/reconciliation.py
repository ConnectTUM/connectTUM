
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
    return await reconcile_proposal(session, proposal_id, settings=settings)


async def repair_orphaned_request(
    session: AsyncSession,
    request_id: UUID,
    *,
    settings: MatchingSettings = matching_settings,
) -> bool:
    async def operation() -> bool:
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
