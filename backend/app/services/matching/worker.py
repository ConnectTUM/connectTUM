"""Run periodic matching and repair scans within one application process.

When enabled, FastAPI lifespan registers and starts a worker and clears
the reference before stopping it. Separate processes can discover the
same work. Database locks, state rechecks and constraints coordinate
writes. Wake signals only affect the registered local task.

Disabling this worker leaves API operations and their reconciliation
paths available. Automatic proposal creation and orphan repair require
an enabled worker in at least one process.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
from collections.abc import Awaitable, Callable
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.matching_config import MatchingSettings, matching_settings
from app.services import notification_delivery
from app.services.matching import engine, reconciliation
from app.services.matching import repository as repo
from app.services.matching.transactions import utc_now

logger = logging.getLogger(__name__)

_current_worker: MatchingWorker | None = None


def set_matching_worker(worker: MatchingWorker | None) -> None:
    """Publish the local wake target or clear it without starting or stopping a task."""
    global _current_worker
    _current_worker = worker


def wake_matching_worker() -> None:
    """Signal the registered worker if present, without waiting for a scan.

    The matching routes call this after successful upsert, stop, resume
    and decline operations, including successful no-ops. Reads and acceptance
    do not signal, even when they commit a change.
    """
    if _current_worker is not None:
        _current_worker.wake()


class MatchingWorker:
    """Process bounded batches sequentially using sessions from a shared factory.

    Each scan starts from the beginning of its query. Repeatedly unchanged
    or failing rows can occupy the same positions across cycles. The engine
    also limits candidates per anchor, so neither coverage of all pairs nor
    a maximum wait is guaranteed.
    """

    def __init__(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        settings: MatchingSettings = matching_settings,
    ) -> None:
        """Keep the session factory and settings for future cycles.

        Task creation is deferred until start. The event records a pending
        wake signal without counting how many callers signalled.
        """
        self._session_factory = session_factory
        self._settings = settings
        self._wake = asyncio.Event()
        self._task: asyncio.Task[None] | None = None

    async def start(self) -> None:
        """Schedule the loop once without waiting for its first cycle.

        A running task is reused. A finished task can be replaced.
        """
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._run(), name="matching-worker")

    async def stop(self) -> None:
        """Cancel and await the task, suppressing its cancellation on shutdown.

        An in-progress cycle can be interrupted. Session contexts clean up open
        transactions and earlier commits remain durable. Shutdown does not drain
        the remaining IDs or queued delivery work.
        """
        task, self._task = self._task, None
        if task is None:
            return
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await task

    def wake(self) -> None:
        """Request an early cycle, coalescing repeated signals in one event.

        A signal during a scan can end the following wait immediately. Each
        cycle clears the event before it starts processing work.
        """
        self._wake.set()

    async def _run(self) -> None:
        """Scan immediately, then wait for a wake signal or a delay after each cycle.

        Success resets the failure count and uses scan_interval_seconds
        (default 30 seconds). After n consecutive cycle failures the delay
        is the base interval times 2 ** min(n, 10), capped by
        worker_max_backoff_seconds (default 300 seconds). Cancellation
        propagates. Individual item failures do not increase backoff.
        """
        failures = 0
        while True:
            self._wake.clear()
            try:
                await self.run_cycle()
                failures = 0
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                failures += 1
                logger.error("Matching cycle failed (%s)", type(exc).__name__)
            delay = self._settings.scan_interval_seconds
            if failures:
                delay = min(
                    self._settings.worker_max_backoff_seconds,
                    delay * 2 ** min(failures, 10),
                )
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(self._wake.wait(), timeout=delay)

    async def run_cycle(self) -> dict[str, int]:
        """Run incomplete, expired, orphaned and searching scans, then deliveries.

        Each discovery phase applies batch_size independently (default 50).
        The first scan finds pending proposals with fewer than two rows
        for participants. The next finds pending deadlines already reached.
        Repairing pending requests without active participation before the
        search scan lets released requests compete in this same cycle.
        An escaping failure skips subsequent phases and reaches the loop's
        backoff handler. There is no transaction spanning the cycle.

        Returns:
            Counts of changes by scan and delivery claims processed. The
            "incomplete" and "expired" counters identify the discovery phase,
            since both use the same reconciliation logic. "delivered" includes
            failed attempts and retries. Delivery processing uses its own sessions
            and returns zero when disabled or no senders are registered.
        """
        return {
            "incomplete": await self._scan(
                repo.incomplete_proposal_ids, self._reconcile_proposal
            ),
            "expired": await self._scan(self._due_ids, self._reconcile_proposal),
            "orphaned": await self._scan(
                repo.orphaned_pending_request_ids, self._repair_orphan
            ),
            "proposed": await self._scan(repo.searching_request_ids, self._match),
            "delivered": await notification_delivery.process_due_deliveries(
                self._session_factory, settings=self._settings
            ),
        }

    async def _due_ids(self, session: AsyncSession, *, limit: int) -> list[UUID]:
        """Discover pending deadlines at or before the current UTC sample.

        Each item samples time again during lifecycle reconciliation.
        """
        return await repo.due_proposal_ids(session, utc_now(), limit=limit)

    async def _scan(
        self,
        discover: Callable[..., Awaitable[list[UUID]]],
        process: Callable[[AsyncSession, UUID], Awaitable[object]],
    ) -> int:
        """Discover one batch of IDs and process each in a fresh session.

        Close the discovery session before processing. The IDs are observations
        without reservations, so each operation must recheck eligibility and
        own its commits. Session exit releases remaining transactional resources.
        Log ordinary item failures and continue. Discovery failures escape and
        task cancellation interrupts the scan.

        Returns:
            The number of truthy item results, excluding no-ops and exceptions.
        """
        async with self._session_factory() as session:
            ids = await discover(session, limit=self._settings.batch_size)
        changed = 0
        for item_id in ids:
            try:
                async with self._session_factory() as session:
                    if await process(session, item_id):
                        changed += 1
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.error(
                    "Matching unit %s failed for %s (%s)",
                    getattr(process, "__name__", "unit"),
                    item_id,
                    type(exc).__name__,
                )
        return changed

    async def _reconcile_proposal(
        self, session: AsyncSession, proposal_id: UUID
    ) -> bool:
        """Return whether lifecycle committed cancellation or expiry for this ID."""
        return await reconciliation.reconcile_proposal_unit(
            session, proposal_id, settings=self._settings
        )

    async def _repair_orphan(self, session: AsyncSession, request_id: UUID) -> bool:
        """Return whether a still-orphaned request was restored to searching."""
        return await reconciliation.repair_orphaned_request(
            session, request_id, settings=self._settings
        )

    async def _match(self, session: AsyncSession, request_id: UUID) -> bool:
        """Count a proposal only if the engine returns its committed ID."""
        return (
            await engine.try_match(session, request_id, settings=self._settings)
            is not None
        )
