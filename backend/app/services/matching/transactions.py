"""Retry matching operations that can repeat discovery after rollback.

The operation controls commits, including any reconciliation it commits
before requesting another pass. A rollback ends only the current transaction
and expires ORM instances in the session. Callers carry stable IDs between
attempts and load the rows they need again.
"""

from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from typing import TypeVar

from sqlalchemy.exc import DBAPIError, IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

T = TypeVar("T")

RETRYABLE_SQLSTATES = frozenset({"40001", "40P01"})  # serialization, deadlock


class StaleDiscovery(Exception):
    """Request another pass after a failed recheck or committed reconciliation."""


class RetriesExhausted(Exception):
    """Signal that no attempt returned within the caller's total budget."""


def utc_now() -> datetime:
    """Sample the application clock as a timezone-aware UTC instant."""
    return datetime.now(UTC)


def is_retryable_db_error(exc: DBAPIError) -> bool:
    """Classify database failures for the matching retry loop.

    Every SQLAlchemy IntegrityError qualifies, including persistent constraint
    violations. Other DBAPI errors qualify only for serialization failure
    (40001) or deadlock (40P01), using the driver's sqlstate or pgcode.
    """
    if isinstance(exc, IntegrityError):
        return True
    sqlstate = getattr(exc.orig, "sqlstate", None) or getattr(exc.orig, "pgcode", None)
    return sqlstate in RETRYABLE_SQLSTATES


"""Run operation with rollback-and-retry on stale or conflicting state.

    operation must be re-entrant: it rediscovers everything on each call and commits itself.
    Any other exception rolls the transaction back and propagates (so a failure during group creation also undoes the second acceptance).
"""


async def run_unit_of_work(
    session: AsyncSession,
    operation: Callable[[], Awaitable[T]],
    *,
    attempts: int,
) -> T:
    """Run a repeatable operation on one session with bounded attempts.

    On StaleDiscovery or a retryable database error, roll back and start
    the operation again if budget remains. There is no delay between passes.
    Other exceptions caught by Exception are rolled back and re-raised.
    Task cancellation bypasses these handlers, leaving session cleanup to
    the surrounding context.

    Args:
        session: Session shared by all attempts. Rollback affects any other
            pending work in it as well.
        operation: Coroutine factory responsible for fresh discovery, locks,
            validation and any commit. A normal return, including a no-op,
            ends the loop without automatic commit or rollback.
        attempts: Total calls allowed, including the first. Engine and orphan
            repair use lock_retry_attempts (three by default). Lifecycle adds
            one for a default of four calls.

    Returns:
        The first normal result, including False or None.

    Raises:
        RetriesExhausted: If all attempts request a retry or the budget is
            empty. Callers translate this into a lifecycle conflict, no
            proposal or an unsuccessful orphan repair.
    """
    for _ in range(attempts):
        try:
            return await operation()
        except StaleDiscovery:
            await session.rollback()
        except DBAPIError as exc:
            await session.rollback()
            if not is_retryable_db_error(exc):
                raise
        except Exception:
            await session.rollback()
            raise
    raise RetriesExhausted
