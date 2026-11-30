from datetime import datetime
from uuid import UUID

from sqlalchemy import DateTime, String, ForeignKey
from sqlalchemy.orm import Mapped, mapped_column
from app.db.external_tables import auth_users
from app.db.base import Base


class PendingRegistration(Base):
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

    first_name: Mapped[str] = mapped_column(
        String(100),
        nullable=False,
    )

    last_name: Mapped[str] = mapped_column(
        String(100),
        nullable=False,
    )

    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
    )
