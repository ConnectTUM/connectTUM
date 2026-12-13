"""Register the external Supabase identity key in application metadata.

The UUID primary key stub lets the User and PendingRegistration mappings
resolve their foreign keys against auth_users.c.id. The deployed database
must already contain auth.users and the identity IDs returned by the
configured Supabase project.
"""

from sqlalchemy import Column, Table, Uuid

from app.db.base import Base


# This declaration registers the stub in memory. The external flag is consumed
# by Alembic's autogeneration hook in backend/alembic/env.py. A direct, unfiltered
# Base.metadata.create_all call would still consider the stub for creation.
auth_users = Table(
    "users",
    Base.metadata,
    Column("id", Uuid, primary_key=True),
    schema="auth",
    info={"external": True},
)
