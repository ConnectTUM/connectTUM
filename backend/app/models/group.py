from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    Enum,
    String,
    Text,
    Uuid,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.enums.group import GroupType


class Group(Base):
    __tablename__ = "groups"

    __table_args__ = (
        CheckConstraint(
            "max_members >= 2",
            name="ck_groups_max_members",
        ),
    )

    id: Mapped[UUID] = mapped_column(
        Uuid,
        primary_key=True,
        default=uuid4,
    )

    type: Mapped[GroupType] = mapped_column(
        Enum(
            GroupType,
            name="group_type",
            values_callable=lambda enum: [member.value for member in enum],
        ),
        nullable=False,
    )

    description: Mapped[str | None] = mapped_column(Text)

    max_members: Mapped[int] = mapped_column(nullable=False)

    course_code: Mapped[str | None] = mapped_column(String(50))

    course_name: Mapped[str | None] = mapped_column(String(150))

    academic_goal: Mapped[str | None] = mapped_column(String(255))

    language: Mapped[str | None] = mapped_column(String(50))

    offered_level: Mapped[str | None] = mapped_column(String(20))

    desired_level: Mapped[str | None] = mapped_column(String(20))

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