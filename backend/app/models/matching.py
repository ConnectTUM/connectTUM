from datetime import datetime, time
from uuid import UUID, uuid4

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    String,
    Text,
    Time,
    UniqueConstraint,
    Uuid,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base


class MatchingRequest(Base):
    __tablename__ = "matching_requests"
    __table_args__ = (
        CheckConstraint(
            "status IN ('inactive','searching','proposal_pending','suspended','completed')",
            name="ck_matching_status",
        ),
        CheckConstraint(
            "min_capacity >= 2 AND max_capacity >= min_capacity",
            name="ck_matching_capacity",
        ),
        CheckConstraint(
            "min_session_duration >= 1 AND max_session_duration BETWEEN min_session_duration AND 1440",
            name="ck_matching_duration",
        ),
        Index("ix_matching_candidates", "status", "course_key"),
    )
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), unique=True
    )
    status: Mapped[str] = mapped_column(String(20), default="searching")
    course: Mapped[str] = mapped_column(String(150))
    course_key: Mapped[str] = mapped_column(String(150))
    study_objectives: Mapped[list[str]] = mapped_column(ARRAY(String(50)))
    academic_ambition: Mapped[str] = mapped_column(String(50))
    collaboration_preference: Mapped[str] = mapped_column(String(50))
    meeting_formats: Mapped[list[str]] = mapped_column(ARRAY(String(20)))
    campuses: Mapped[list[str]] = mapped_column(ARRAY(String(50)))
    min_capacity: Mapped[int]
    max_capacity: Mapped[int]
    min_session_duration: Mapped[int]
    max_session_duration: Mapped[int]
    preference_version: Mapped[int] = mapped_column(default=1, server_default="1")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    availability: Mapped[list["MatchingAvailabilitySlot"]] = relationship(
        cascade="all, delete-orphan", passive_deletes=True, lazy="raise"
    )


class MatchingAvailabilitySlot(Base):
    __tablename__ = "matching_availability_slots"
    __table_args__ = (
        CheckConstraint(
            "weekday BETWEEN 1 AND 7 AND available_from < available_until",
            name="ck_matching_slot",
        ),
        UniqueConstraint(
            "request_id",
            "weekday",
            "available_from",
            "available_until",
            name="uq_matching_slot",
        ),
    )
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    request_id: Mapped[UUID] = mapped_column(
        ForeignKey("matching_requests.id", ondelete="CASCADE")
    )
    weekday: Mapped[int]
    available_from: Mapped[time] = mapped_column(Time)
    available_until: Mapped[time] = mapped_column(Time)


class MatchProposal(Base):
    __tablename__ = "match_proposals"
    __table_args__ = (
        CheckConstraint(
            "status IN ('pending','completed','declined','expired','cancelled')",
            name="ck_proposal_status",
        ),
        CheckConstraint("expires_at > created_at", name="ck_proposal_expiry"),
        Index("ix_proposal_expiry", "status", "expires_at"),
    )
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    status: Mapped[str] = mapped_column(String(20), default="pending")
    group_spec: Mapped[dict] = mapped_column(JSONB)
    group_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("groups.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    participants: Mapped[list["MatchProposalParticipant"]] = relationship(
        cascade="all, delete-orphan", passive_deletes=True, lazy="raise"
    )


class MatchProposalParticipant(Base):
    __tablename__ = "match_proposal_participants"
    __table_args__ = (
        CheckConstraint(
            "decision IN ('pending','accepted','declined')",
            name="ck_participant_decision",
        ),
        Index(
            "uq_active_proposal_request",
            "request_id",
            unique=True,
            postgresql_where=text("active"),
        ),
    )
    proposal_id: Mapped[UUID] = mapped_column(
        ForeignKey("match_proposals.id", ondelete="CASCADE"), primary_key=True
    )
    request_id: Mapped[UUID] = mapped_column(
        ForeignKey("matching_requests.id", ondelete="CASCADE"), primary_key=True
    )
    preference_version: Mapped[int]
    decision: Mapped[str] = mapped_column(String(20), default="pending")
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    active: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default=text("true")
    )


class Notification(Base):
    __tablename__ = "notifications"
    __table_args__ = (Index("ix_notifications_user_created", "user_id", "created_at"),)
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    kind: Mapped[str] = mapped_column(String(50))
    payload: Mapped[dict] = mapped_column(JSONB)
    deduplication_key: Mapped[str] = mapped_column(String(200), unique=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class PushSubscription(Base):
    __tablename__ = "push_subscriptions"
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    endpoint: Mapped[str] = mapped_column(Text, unique=True)
    p256dh: Mapped[str] = mapped_column(Text)
    auth: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class NotificationDelivery(Base):
    __tablename__ = "notification_deliveries"
    __table_args__ = (
        UniqueConstraint(
            "notification_id",
            "channel",
            "destination_key",
            name="uq_notification_delivery",
        ),
        CheckConstraint("attempts >= 0", name="ck_delivery_attempts"),
        Index("ix_delivery_retry", "status", "next_attempt_at"),
    )
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    notification_id: Mapped[UUID] = mapped_column(
        ForeignKey("notifications.id", ondelete="CASCADE")
    )
    channel: Mapped[str] = mapped_column(String(20))
    destination_key: Mapped[str] = mapped_column(String(255))
    subscription_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("push_subscriptions.id", ondelete="CASCADE")
    )
    status: Mapped[str] = mapped_column(String(20), default="pending")
    attempts: Mapped[int] = mapped_column(default=0, server_default="0")
    next_attempt_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    delivered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_error: Mapped[str | None] = mapped_column(Text)
