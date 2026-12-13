"""Define the shared SQLAlchemy declarative base for application mappings."""

from sqlalchemy.orm import DeclarativeBase


class Base(DeclarativeBase):
    """Own the metadata collection shared by the ORM models and Alembic.

    Importing app.models registers the application tables and the external
    identity reference in Base.metadata. Registration builds the in-memory
    schema description. Alembic migrations manage the deployed schema.
    """

    pass
