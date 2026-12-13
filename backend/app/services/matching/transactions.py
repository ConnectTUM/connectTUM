"""
the retry loop and StaleDiscoverydiscover, lock, revalidate, roll back and retry
also if (unique user_id, partial unique active-participant index, notification de-duplication),PostgreSQL serialization/deadlock errors"""

from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from typing import TypeVar

from sqlalchemy.exc import DBAPIError, IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

T = TypeVar("T")

RETRYABLE_SQLSTATES = frozenset({"40001", "40P01"})  # serialization, deadlock


class StaleDiscovery(Exception):
    """Unlocked discovery no longer matches the locked state; retry."""


class RetriesExhausted(Exception):
    """The unit of work could not complete within the retry budget."""


def utc_now() -> datetime:
    return datetime.now(UTC)


def is_retryable_db_error(exc: DBAPIError) -> bool:
    if isinstance(exc, IntegrityError):
        return True
    sqlstate = getattr(exc.orig, "sqlstate", None) or getattr(exc.orig, "pgcode", None)
    return sqlstate in RETRYABLE_SQLSTATES


"""Run operation with rollback-and-retry on stale or conflicting state.

    operation must be re-entrant: it rediscovers everything on each call andcommits itself. 
    Any other exception rolls the transaction back and propagates (so a failure during group creation also undoes the second acceptance).
"""


async def run_unit_of_work(
    session: AsyncSession,
    operation: Callable[[], Awaitable[T]],
    *,
    attempts: int,
) -> T:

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
