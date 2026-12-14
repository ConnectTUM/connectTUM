"""Check request-session ownership at the async dependency boundary.

Drive the get_db generator with a simulated session factory. Normal exit
closes the context without committing. Injecting an exception at the yield
checks rollback, context exit and propagation of the original error.
"""

import asyncio
from unittest.mock import MagicMock

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import session as db_session


@pytest.fixture
def session():
    return MagicMock(spec=AsyncSession)


@pytest.fixture
def session_factory(session, monkeypatch):
    """Replace the factory with a context manager that records entry and exit."""
    context_manager = MagicMock()
    context_manager.__aenter__.return_value = session
    context_manager.__aexit__.return_value = False

    factory = MagicMock(return_value=context_manager)

    monkeypatch.setattr(
        db_session,
        "AsyncSessionLocal",
        factory,
    )

    return factory


def test_database_session_lifecycle(session, session_factory):
    async def execute():
        dependency = db_session.get_db()

        result = await anext(dependency)

        assert result is session

        with pytest.raises(StopAsyncIteration):
            await anext(dependency)

    asyncio.run(execute())

    session_factory.assert_called_once()

    context_manager = session_factory.return_value

    context_manager.__aenter__.assert_awaited_once()
    context_manager.__aexit__.assert_awaited_once()

    session.rollback.assert_not_awaited()
    session.commit.assert_not_awaited()


# Throw the failure at the suspended yield, as a request dependency would
# receive an exception from its consumer.
def test_database_session_rollback(session, session_factory):
    error = RuntimeError("Simulated database failure")

    async def execute():
        dependency = db_session.get_db()

        result = await anext(dependency)

        assert result is session

        with pytest.raises(RuntimeError) as exc:
            await dependency.athrow(error)

        assert exc.value is error

    asyncio.run(execute())

    session.rollback.assert_awaited_once()
    session.commit.assert_not_awaited()

    context_manager = session_factory.return_value

    context_manager.__aenter__.assert_awaited_once()
    context_manager.__aexit__.assert_awaited_once()
