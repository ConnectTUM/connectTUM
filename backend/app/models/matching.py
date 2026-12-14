"""Map persistent matching preferences, proposals and notification records.

Alembic revision c93a42e7b015 defines the database tables for these mappings.
UUID primary keys declared with uuid4 and status defaults declared with
default= are supplied by SQLAlchemy on insert. Server defaults are identified
separately where the database supplies values. Services also set IDs,
timestamps and initial states explicitly on their write paths.
"""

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
    """Keep a user's current matching preferences across search lifecycles.

    The required, unique user foreign key allows at most one request per
    account, including inactive, suspended and completed requests. Stopping
    preserves the row, preferences and availability for later use. Account
    deletion cascades to the request, its slots and proposal participation.
    """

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
        # Candidate selection filters by searching status and normalized course.
        Index("ix_matching_candidates", "status", "course_key"),
    )
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), unique=True
    )
    # A checked MatchingStatus string. The ORM default starts new rows
    # searching. Lifecycle operations control subsequent transitions.
    status: Mapped[str] = mapped_column(String(20), default="searching")
    # Keep the submitted course label alongside a lookup key with whitespace
    # removed and letters lowercased.
    course: Mapped[str] = mapped_column(String(150))
    course_key: Mapped[str] = mapped_column(String(150))
    # Input schemas validate the academic preferences and meeting format
    # codes. The service stores objectives and formats in sorted arrays and
    # normalizes and sorts campus identifiers. Input validation requires
    # campuses for physical formats and an empty list for online only.
    study_objectives: Mapped[list[str]] = mapped_column(ARRAY(String(50)))
    academic_ambition: Mapped[str] = mapped_column(String(50))
    collaboration_preference: Mapped[str] = mapped_column(String(50))
    meeting_formats: Mapped[list[str]] = mapped_column(ARRAY(String(20)))
    campuses: Mapped[list[str]] = mapped_column(ARRAY(String(50)))
    # Inclusive bounds in members and whole minutes. Database checks require
    # ordered bounds, capacity of at least two and durations within 1–1440.
    min_capacity: Mapped[int]
    max_capacity: Mapped[int]
    min_session_duration: Mapped[int]
    max_session_duration: Mapped[int]
    # Starts at one in both ORM and database. The lifecycle increments it
    # when normalized preferences or availability change. Proposals snapshot
    # this version to detect stale decisions and suppress repeat pairings.
    preference_version: Mapped[int] = mapped_column(default=1, server_default="1")
    # Both time-zone-aware timestamps default to now() in the database.
    # State and preference changes can set updated_at explicitly. Scans
    # order searching requests by updated_at and then by ID.
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    # API validation requires 1–28 slots. The collection needs explicit
    # loading and supports ORM orphan removal. The slot foreign key supplies
    # database cascades, including when the collection is unloaded.
    availability: Mapped[list["MatchingAvailabilitySlot"]] = relationship(
        cascade="all, delete-orphan", passive_deletes=True, lazy="raise"
    )


class MatchingAvailabilitySlot(Base):
    """Represent one recurring availability window owned by a request.

    A request can have many windows. The unique request, weekday and time
    tuple rejects identical windows, while distinct overlapping windows are
    valid. The matching compatibility service merges overlapping or touching
    windows before intersecting schedules.
    """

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
    # Required local weekday and times. The check limits weekdays to Monday=1
    # through Sunday=7 and requires start before end within a day. TIME stores
    # no time zone. Input validation rejects offsets.
    weekday: Mapped[int]
    available_from: Mapped[time] = mapped_column(Time)
    available_until: Mapped[time] = mapped_column(Time)


class MatchProposal(Base):
    """Persist a suggested study group and the outcome of participant consent.

    The engine starts a pending proposal with two participants. Mutual
    acceptance creates a group and completes the proposal. Decline, expiry
    and cancellation also close it. The database checks the status vocabulary
    and deadline order. Services enforce participant counts when creating
    proposals and reconcile pending proposals with a missing participant.
    """

    __tablename__ = "match_proposals"
    __table_args__ = (
        CheckConstraint(
            "status IN ('pending','completed','declined','expired','cancelled')",
            name="ck_proposal_status",
        ),
        CheckConstraint("expires_at > created_at", name="ck_proposal_expiry"),
        # Support scans for pending proposals at or past their deadlines.
        Index("ix_proposal_expiry", "status", "expires_at"),
    )
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    status: Mapped[str] = mapped_column(String(20), default="pending")
    # Required JSONB snapshot of StudyGroupCreate, including the proposed
    # preferences and schedule. The acceptance service revalidates it before
    # staging the group. PostgreSQL stores the JSON without a field schema.
    group_spec: Mapped[dict] = mapped_column(JSONB)
    # Optional result group, set on mutual acceptance. Group deletion clears
    # the reference and preserves the proposal. The reference is non-unique.
    group_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("groups.id", ondelete="SET NULL")
    )
    # Time-zone-aware instants. The engine sets creation and computes expiry
    # from the configured lifetime. Creation has a server default of now().
    # At expires_at the pending proposal is due for reconciliation.
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    # Load participants explicitly. Closing the proposal keeps these rows for
    # history. Removing them from the loaded collection can delete them, and
    # deleting the proposal cascades to them even when unloaded.
    participants: Mapped[list["MatchProposalParticipant"]] = relationship(
        cascade="all, delete-orphan", passive_deletes=True, lazy="raise"
    )


class MatchProposalParticipant(Base):
    """Associate one matching request with a proposal and record its decision.

    The composite primary key allows a request to occur once per proposal.
    Deleting either parent removes the row. The partial unique index reserves
    an active place for a request in at most one proposal while allowing
    inactive history across proposals.
    """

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
    # Snapshot of the request version at proposal creation. Decision handling
    # requires current versions and active rows. Pair suppression uses the
    # retained versions after closure.
    preference_version: Mapped[int]
    # The ORM defaults to pending. A recorded accept or decline has a
    # time-zone-aware decision timestamp. The check restricts the decision
    # strings, and services maintain the relationship to decided_at.
    decision: Mapped[str] = mapped_column(String(20), default="pending")
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Both ORM and database default to active. Closing a proposal clears all
    # its active flags, including for participants who never responded.
    active: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default=text("true")
    )


class Notification(Base):
    """Store an in-app matching update for one recipient.

    The required user foreign key owns the row, and notification queries and
    read updates are scoped to that user. Account deletion removes these
    notifications and their deliveries. Deleting a proposal or result group
    leaves its identifiers in retained notification payloads.
    """

    __tablename__ = "notifications"
    # Support the per-recipient list ordered by creation time.
    __table_args__ = (Index("ix_notifications_user_created", "user_id", "created_at"),)
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    # Services write NotificationKind strings. Payloads contain a proposal UUID
    # string, a nullable group UUID string and, for new proposals, an ISO 8601
    # expiry. The API validates the payload shape. Embedded IDs have no foreign
    # keys, and the kind column accepts arbitrary strings at the database.
    kind: Mapped[str] = mapped_column(String(50))
    payload: Mapped[dict] = mapped_column(JSONB)
    # Globally unique proposal ID, recipient ID and kind joined with colons.
    # The staging insert suppresses duplicates within the caller's transaction.
    deduplication_key: Mapped[str] = mapped_column(String(200), unique=True)
    # Time-zone-aware creation defaults to now() at the database. Null read_at
    # means unread, and marking the row read records the first read instant.
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class PushSubscription(Base):
    """Store a browser push destination and its keys for one user.

    Each user may register multiple endpoints. An endpoint is globally unique,
    and the service permits key rotation only for its existing owner.
    Deleting the user removes their subscriptions. Deleting a subscription
    removes all deliveries that reference it, including terminal history.
    """

    __tablename__ = "push_subscriptions"
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    # The user index supports destination lookup when staging push deliveries.
    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    # The service validates the HTTPS endpoint against permitted push hosts.
    # Both the P-256 public key and authentication secret are required text.
    endpoint: Mapped[str] = mapped_column(Text, unique=True)
    p256dh: Mapped[str] = mapped_column(Text)
    auth: Mapped[str] = mapped_column(Text)
    # Time-zone-aware initial registration time, defaulted by the database.
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class NotificationDelivery(Base):
    """Track one external delivery per notification, channel and destination.

    A notification can have many deliveries. Its deletion cascades to them,
    as does deletion of a referenced push subscription. The unique
    notification, channel and destination tuple deduplicates staging. The
    worker leases due rows and records outcomes separately from sending, so
    retries can cause duplicate sends.
    """

    __tablename__ = "notification_deliveries"
    __table_args__ = (
        UniqueConstraint(
            "notification_id",
            "channel",
            "destination_key",
            name="uq_notification_delivery",
        ),
        CheckConstraint("attempts >= 0", name="ck_delivery_attempts"),
        # Work discovery filters by status and scheduled time or lease expiry.
        Index("ix_delivery_retry", "status", "next_attempt_at"),
    )
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    notification_id: Mapped[UUID] = mapped_column(
        ForeignKey("notifications.id", ondelete="CASCADE")
    )
    # Services use DeliveryChannel values. The destination key is the
    # subscription UUID as text for push or the recipient UUID as text for
    # email. The subscription reference is optional in SQL. The worker checks
    # push subscription ownership before sending.
    channel: Mapped[str] = mapped_column(String(20))
    destination_key: Mapped[str] = mapped_column(String(255))
    subscription_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("push_subscriptions.id", ondelete="CASCADE")
    )
    # DeliveryStatus strings are governed by the worker. Pending is an ORM
    # insert default. The nonnegative claim counter starts at zero in both
    # ORM and database and increments before a send.
    status: Mapped[str] = mapped_column(String(20), default="pending")
    attempts: Mapped[int] = mapped_column(default=0, server_default="0")
    # Time-zone-aware next eligible attempt for pending rows and lease
    # deadline for sending rows. A new row is due at the server's now().
    next_attempt_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    # Success records a time-zone-aware delivery timestamp. The worker stores
    # a sanitized diagnostic on retry or failure. Both fields are nullable.
    delivered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_error: Mapped[str | None] = mapped_column(Text)
