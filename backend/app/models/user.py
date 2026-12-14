"""Map established application accounts to external Supabase identities."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import DateTime, Enum, String, func, ForeignKey
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base
from app.enums.user import UserRole, UserStatus
from typing import TYPE_CHECKING
from app.db.external_tables import auth_users

if TYPE_CHECKING:
    from app.models.group_member import GroupMember
    from app.models.profile import Profile


class User(Base):
    """Store the local role and access status of a registered account.

    The required, unique email identifies the account locally. The primary key
    is the Supabase identity UUID, shared with the external auth.users row.
    Deleting that identity cascades to the local account. Deleting the local
    row affects its application dependents and leaves the upstream identity.
    """

    __tablename__ = "users"

    id: Mapped[UUID] = mapped_column(
        ForeignKey(auth_users.c.id, ondelete="CASCADE"),
        primary_key=True,
    )
    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False)

    # Native PostgreSQL enums store the lowercase values. New rows default
    # to student and active at the database.
    role: Mapped[UserRole] = mapped_column(
        Enum(
            UserRole,
            name="user_role",
            values_callable=lambda enum: [member.value for member in enum],
        ),
        nullable=False,
        server_default=UserRole.STUDENT.value,
    )

    status: Mapped[UserStatus] = mapped_column(
        Enum(
            UserStatus,
            name="user_status",
            values_callable=lambda enum: [member.value for member in enum],
        ),
        nullable=False,
        server_default=UserStatus.ACTIVE.value,
    )

    # For suspended accounts, null means no end. At or after a set deadline
    # the access check allows the account without rewriting its stored status.
    suspended_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    # Time-zone-aware audit timestamps start at the database clock. SQLAlchemy
    # supplies the update expression on applicable writes.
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

    # A user has zero or one profile and can belong to many groups. Both
    # relationships require explicit loading. Removing a related object can
    # delete it through ORM orphan removal, and the foreign keys cascade on
    # account deletion. Matching requests, notifications and push
    # subscriptions also cascade through their user foreign keys. Creator
    # references on groups are cleared.
    profile: Mapped["Profile | None"] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
        passive_deletes=True,
        lazy="raise",
    )

    group_members: Mapped[list["GroupMember"]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
        passive_deletes=True,
        lazy="raise",
    )
