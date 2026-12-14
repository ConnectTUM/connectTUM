# Alembic uses the validated settings in backend/app/core/config.py.
# In both modes, process environment values take precedence over the .env file
# in the working directory. Importing settings validates the full settings
# object, including the required Supabase fields.
import asyncio
from logging.config import fileConfig

from alembic import context
from sqlalchemy import Connection, pool
from sqlalchemy.ext.asyncio import create_async_engine

import app.models  # noqa: F401
from app.core.config import settings
from app.db.base import Base

config = context.config

# The Alembic configuration file supplies logging here. The database URL is
# passed directly from application settings when configuring migrations.
if config.config_file_name is not None:
    fileConfig(config.config_file_name)

# Importing app.models registers ORM tables and the auth.users key stub on Base.
target_metadata = Base.metadata


def include_object(obj, name, type_, reflected, compare_to):
    # Keep the external key in metadata for foreign-key resolution and omit
    # its marked table from autogeneration. This hook applies to schema
    # comparison. Autogeneration cannot reconstruct this history's explicit
    # security SQL or data changes.
    if type_ == "table" and obj.info.get("external", False):
        return False

    return True


def run_migrations_offline() -> None:
    # Render SQL with literal values using the URL's dialect and no connection.
    # Alembic emits transaction directives. Data-dependent checks run when
    # the resulting SQL is applied.
    context.configure(
        url=settings.database_url,
        target_metadata=target_metadata,
        include_object=include_object,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )

    with context.begin_transaction():
        context.run_migrations()


def do_run_migrations(connection: Connection) -> None:
    context.configure(
        connection=connection,
        target_metadata=target_metadata,
        include_object=include_object,
    )

    # Alembic manages the migration transaction on the supplied connection.
    with context.begin_transaction():
        context.run_migrations()


async def run_async_migrations() -> None:
    # Online migration owns a short-lived, non-pooled engine and connection.
    # run_sync passes that connection to Alembic's synchronous operations.
    # API startup uses its runtime session factory for the optional worker.
    # Schema provisioning is a separate step.
    connectable = create_async_engine(
        settings.database_url,
        poolclass=pool.NullPool,
    )

    try:
        async with connectable.connect() as connection:
            await connection.run_sync(do_run_migrations)
    finally:
        await connectable.dispose()


def run_migrations_online() -> None:
    asyncio.run(run_async_migrations())


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
