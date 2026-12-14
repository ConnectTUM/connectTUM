"""Map personal and academic profile data owned by a local account."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import DateTime, ForeignKey, Integer, String, Text, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from app.models.user import User


class Profile(Base):
    """Represent onboarding and optional profile details for one user.

    The primary key is also the required user foreign key, so each account can
    have at most one profile. User deletion cascades to the profile. The
    database allows a profile with just names and timestamps. The application
    computes completeness from nonblank names, degree program, degree level
    and native language, plus an integer semester from 1 through 20.
    """

    __tablename__ = "profiles"

    id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"),
        primary_key=True,
    )

    # The registration flow supplies both required names.
    first_name: Mapped[str] = mapped_column(String(100), nullable=False)

    last_name: Mapped[str] = mapped_column(String(100), nullable=False)

    # Program and level are nullable text, and semester is a nullable ordinal
    # count. The profile update schema validates the semester range.
    degree_program: Mapped[str | None] = mapped_column(String(150))

    degree_level: Mapped[str | None] = mapped_column(String(30))

    semester: Mapped[int | None] = mapped_column(Integer)

    # Optional self-description. Native language is nullable in storage and
    # required by the application's completeness check.
    bio: Mapped[str | None] = mapped_column(Text)

    native_language: Mapped[str | None] = mapped_column(String(50))

    # The profile schema validates a list of language, proficiency and goal
    # objects. JSONB stores the list as supplied, with Python None mapped to
    # SQL NULL and an empty list represented separately.
    learning_languages: Mapped[list[dict[str, str]] | None] = mapped_column(
        JSONB(none_as_null=True)
    )

    # Optional free-text goals for the user's profile.
    academic_goals: Mapped[str | None] = mapped_column(Text)

    # Both time-zone-aware timestamps default to the database clock on insert.
    # SQLAlchemy supplies updated_at on applicable updates.
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )

    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    # Load the owning account explicitly when it is needed.
    user: Mapped["User"] = relationship(
        back_populates="profile",
        lazy="raise",
    )
