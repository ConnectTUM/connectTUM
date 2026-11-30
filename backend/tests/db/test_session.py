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
