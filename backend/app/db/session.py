"""Provide the runtime async engine and session factory.

The engine and factory are built at import from the configured SQLAlchemy
database URL. Connections are acquired as sessions perform database work.
FastAPI requests and matching worker operations use separate sessions from
the same factory.
"""

from collections.abc import AsyncIterator

from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from app.core.config import settings

# Check pooled connections on checkout so stale connections can be replaced
# before use. Failures during an in-flight transaction still reach the caller.
engine = create_async_engine(
    settings.database_url,
    pool_pre_ping=True,
)

# Preserve loaded attributes across commit so reading them afterward does not
# trigger an implicit refresh. Callers can refresh or requery for current data.
AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    expire_on_commit=False,
)


async def get_db() -> AsyncIterator[AsyncSession]:
    """Yield a session for FastAPI dependencies and close it on exit.

    FastAPI's default dependency caching lets account and profile checks
    share this session with the endpoint. Services own transaction boundaries
    and commit explicitly. Session closure releases checked-out connections
    and ends any remaining uncommitted transaction, even on a normal exit.

    Yields:
        The session used by database-dependent operations in the request.

    Raises:
        Exception: An exception propagated into the dependency is re-raised
            after rollback. Rollback affects the current transaction only,
            leaving prior commits intact.
    """
    async with AsyncSessionLocal() as session:
        try:
            yield session
        except Exception:
            await session.rollback()
            raise
