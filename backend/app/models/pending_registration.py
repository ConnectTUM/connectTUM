"""Map local registration data retained while email verification is pending."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import DateTime, String, ForeignKey
from sqlalchemy.orm import Mapped, mapped_column
from app.db.external_tables import auth_users
from app.db.base import Base


class PendingRegistration(Base):
    """Hold the data needed to create a local account and its initial profile.

    Registration keys the row by email. A required, unique auth_user_id limits
    each external Supabase identity to one pending row, independently of
    uniqueness in the established account table. Deleting the identity
    cascades to the pending row. Finalization removes it in the same local
    transaction that creates the user and profile.
    """

    __tablename__ = "pending_registrations"

    email: Mapped[str] = mapped_column(
        String(255),
        primary_key=True,
    )

    auth_user_id: Mapped[UUID] = mapped_column(
        ForeignKey(auth_users.c.id, ondelete="CASCADE"),
        unique=True,
        nullable=False,
    )

    # Required names are carried forward into the initial profile.
    first_name: Mapped[str] = mapped_column(
        String(100),
        nullable=False,
    )

    last_name: Mapped[str] = mapped_column(
        String(100),
        nullable=False,
    )

    # Required time-zone-aware local verification deadline. Registration and
    # resend compute it from the configured lifetime. Email verification
    # checks it, while login recovery uses upstream confirmation and identity
    # correspondence. Reaching the deadline leaves the row in place.
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
    )
