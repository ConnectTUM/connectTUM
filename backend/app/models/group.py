from datetime import datetime, time
from uuid import UUID, uuid4
from typing import TYPE_CHECKING
from sqlalchemy import (
    CheckConstraint,
    DateTime,
    Enum,
    ForeignKey,
    Index,
    SmallInteger,
    String,
    Text,
    Time,
    Uuid,
    func,
)
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.orm import Mapped, mapped_column, relationship
from app.db.base import Base
from app.enums.group import GroupType

if TYPE_CHECKING:
    from app.models.group_member import GroupMember


class Group(Base):
    __tablename__ = "groups"

    __table_args__ = (
        CheckConstraint(
            "max_members >= 2",
            name="ck_groups_max_members",
        ),
        CheckConstraint(
            "start_time < end_time",
            name="ck_groups_time_order",
        ),
        CheckConstraint(
            "weekday BETWEEN 1 AND 7",
            name="ck_groups_weekday",
        ),
        CheckConstraint(
            "type <> 'study' OR ("
            "course_key IS NOT NULL AND "
            "study_objectives IS NOT NULL AND cardinality(study_objectives) > 0 "
            "AND academic_ambition IS NOT NULL "
            "AND collaboration_preference IS NOT NULL "
            "AND meeting_format IS NOT NULL AND ("
            "(meeting_format = 'online' AND campus IS NULL) OR "
            "(meeting_format IN ('in_person', 'hybrid') AND campus IS NOT NULL)"
            ") "
            "AND weekday IS NOT NULL AND start_time IS NOT NULL "
            "AND end_time IS NOT NULL)",
            name="ck_groups_study_fields",
        ),
        # speeds up searching for study groups with specific attributes
        Index(
            "ix_groups_study_match",
            "type",
            "course_key",
            "weekday",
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

    course_key: Mapped[str | None] = mapped_column(String(150))

    study_objectives: Mapped[list[str] | None] = mapped_column(ARRAY(String(50)))
    academic_ambition: Mapped[str | None] = mapped_column(String(50))
    collaboration_preference: Mapped[str | None] = mapped_column(String(50))
    meeting_format: Mapped[str | None] = mapped_column(String(20))
    campus: Mapped[str | None] = mapped_column(String(50))

    weekday: Mapped[int | None] = mapped_column(SmallInteger)
    start_time: Mapped[time | None] = mapped_column(Time)
    end_time: Mapped[time | None] = mapped_column(Time)

    created_by: Mapped[UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL", name="fk_groups_created_by_users"),
    )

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

    members: Mapped[list["GroupMember"]] = relationship(
        back_populates="group",
        cascade="all, delete-orphan",
        passive_deletes=True,
        lazy="raise",
    )
