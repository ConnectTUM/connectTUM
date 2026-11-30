from sqlalchemy import Column, Table, Uuid

from app.db.base import Base


auth_users = Table(
    "users",
    Base.metadata,
    Column("id", Uuid, primary_key=True),
    schema="auth",
    info={"external": True},
)
