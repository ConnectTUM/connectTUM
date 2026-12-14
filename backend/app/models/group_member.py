"""Map the many-to-many association between accounts and groups."""

from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import (
    DateTime,
    ForeignKey,
    UniqueConstraint,
    Uuid,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship
from app.db.base import Base
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from app.models.group import Group
    from app.models.user import User


class GroupMember(Base):
    """Record one user's membership in one group and when it began.

    Both parents are required. The unique group and user pair prevents
    duplicate memberships and supports lookups by group. Deleting either
    parent cascades to its membership rows. The leave service can delete a
    group after removing its last member. Cascading user deletion can leave
    an empty group because it bypasses that service.
    """

    __tablename__ = "group_members"

    __table_args__ = (
        UniqueConstraint(
            "group_id",
            "user_id",
            name="uq_group_members_group_user",
        ),
    )

    # A separate UUID identifies the membership and defaults to uuid4 in the ORM.
    id: Mapped[UUID] = mapped_column(
        Uuid,
        primary_key=True,
        default=uuid4,
    )

    group_id: Mapped[UUID] = mapped_column(
        ForeignKey("groups.id", ondelete="CASCADE"),
        nullable=False,
    )

    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Time-zone-aware insertion time, assigned by the database clock.
    joined_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )

    # Access to either parent requires explicit loading.
    group: Mapped["Group"] = relationship(
        back_populates="members",
        lazy="raise",
    )

    user: Mapped["User"] = relationship(
        back_populates="group_members",
        lazy="raise",
    )
