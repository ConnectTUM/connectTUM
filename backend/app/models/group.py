"""Map group listings, their discovery attributes and membership collection."""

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
    """Store a study group or language listing in a shared table.

    The native group type selects the applicable fields. The database requires
    a capacity of at least two and checks study preferences and scheduling.
    The service checks initial membership against capacity and locks the
    group before counting members during a join. Language listing fields are
    nullable, and the group creation route currently implements study only.
    """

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
        # Study discovery filters by type, normalized course key and weekday.
        Index(
            "ix_groups_study_match",
            "type",
            "course_key",
            "weekday",
        ),
    )

    # Application-generated UUID. The ORM uses uuid4 when no ID is supplied.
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

    # Optional listing text and the required capacity in members. Current
    # membership is derived from group_members.
    description: Mapped[str | None] = mapped_column(Text)

    max_members: Mapped[int] = mapped_column(nullable=False)

    # The study creation schema requires a display course name and accepts an
    # optional course code. The service removes whitespace and lowercases the
    # name to build course_key. The study check requires the derived key.
    course_code: Mapped[str | None] = mapped_column(String(50))

    course_name: Mapped[str | None] = mapped_column(String(150))

    course_key: Mapped[str | None] = mapped_column(String(150))

    # Study rows require a nonempty objectives array, an ambition, a
    # collaboration preference and a meeting format. Schemas validate the
    # preference vocabulary and unique objectives. The study check also
    # requires a campus for in-person and hybrid meetings and null for online.
    study_objectives: Mapped[list[str] | None] = mapped_column(ARRAY(String(50)))
    academic_ambition: Mapped[str | None] = mapped_column(String(50))
    collaboration_preference: Mapped[str | None] = mapped_column(String(50))
    meeting_format: Mapped[str | None] = mapped_column(String(20))
    campus: Mapped[str | None] = mapped_column(String(50))

    # A study listing has one weekly window, Monday=1 through Sunday=7.
    # The two local clock times carry no offset and must be ordered within
    # the same day. These columns are nullable for language listings.
    weekday: Mapped[int | None] = mapped_column(SmallInteger)
    start_time: Mapped[time | None] = mapped_column(Time)
    end_time: Mapped[time | None] = mapped_column(Time)

    # Optional creator attribution. Direct creation includes the creator as an
    # initial member, while matching creates the group without a creator.
    # A group that remains after its creator leaves retains this reference.
    # Account deletion clears it. Membership is tracked through group_members.
    created_by: Mapped[UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL", name="fk_groups_created_by_users"),
    )

    # Language listings can describe the language, current level offered and
    # level sought using nullable text.
    language: Mapped[str | None] = mapped_column(String(50))

    offered_level: Mapped[str | None] = mapped_column(String(20))

    desired_level: Mapped[str | None] = mapped_column(String(20))

    # The database initializes both time-zone-aware timestamps on insert.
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

    # Load membership rows explicitly. Removing a member from the loaded
    # collection can delete that row, and deleting the group cascades to its
    # memberships even when the collection is unloaded. Any proposals pointing
    # to this group retain their history with the result reference cleared.
    members: Mapped[list["GroupMember"]] = relationship(
        back_populates="group",
        cascade="all, delete-orphan",
        passive_deletes=True,
        lazy="raise",
    )
