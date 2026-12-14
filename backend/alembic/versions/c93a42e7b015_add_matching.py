"""Add persistent matching and notification infrastructure."""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql
from alembic import op

revision = "c93a42e7b015"
down_revision = "b82f31d6a904"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Add matching and notification storage after the study-preference change.
    # Existing users and groups receive no matching rows or notifications.
    # The next revision applies the explicit RLS and revocation statements.

    # One request per user across all statuses lets the service reuse the row.
    # SQL defaults the preference version to one. The lifecycle increments it
    # when preferences or availability change. The request and proposal status
    # checks restrict allowed values. Their initial status defaults live in the
    # ORM and are absent from this DDL.
    op.create_table(
        "matching_requests",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column("course", sa.String(length=150), nullable=False),
        sa.Column("course_key", sa.String(length=150), nullable=False),
        sa.Column(
            "study_objectives", postgresql.ARRAY(sa.String(length=50)), nullable=False
        ),
        sa.Column("academic_ambition", sa.String(length=50), nullable=False),
        sa.Column("collaboration_preference", sa.String(length=50), nullable=False),
        sa.Column(
            "meeting_formats", postgresql.ARRAY(sa.String(length=20)), nullable=False
        ),
        sa.Column("campuses", postgresql.ARRAY(sa.String(length=50)), nullable=False),
        sa.Column("min_capacity", sa.Integer(), nullable=False),
        sa.Column("max_capacity", sa.Integer(), nullable=False),
        sa.Column("min_session_duration", sa.Integer(), nullable=False),
        sa.Column("max_session_duration", sa.Integer(), nullable=False),
        sa.Column(
            "preference_version", sa.Integer(), server_default="1", nullable=False
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "status IN ('inactive','searching','proposal_pending','suspended','completed')",
            name="ck_matching_status",
        ),
        sa.CheckConstraint(
            "min_capacity >= 2 AND max_capacity >= min_capacity",
            name="ck_matching_capacity",
        ),
        sa.CheckConstraint(
            "min_session_duration >= 1 AND max_session_duration BETWEEN min_session_duration AND 1440",
            name="ck_matching_duration",
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id"),
    )
    op.create_index(
        "ix_matching_candidates",
        "matching_requests",
        ["status", "course_key"],
        unique=False,
    )
    # Each request can store several weekly windows. SQL checks the weekday
    # and time order and rejects exact duplicates. The API sets the slot count
    # bounds, and the matcher handles overlaps between distinct windows.
    op.create_table(
        "matching_availability_slots",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("request_id", sa.Uuid(), nullable=False),
        sa.Column("weekday", sa.Integer(), nullable=False),
        sa.Column("available_from", sa.Time(), nullable=False),
        sa.Column("available_until", sa.Time(), nullable=False),
        sa.CheckConstraint(
            "weekday BETWEEN 1 AND 7 AND available_from < available_until",
            name="ck_matching_slot",
        ),
        sa.ForeignKeyConstraint(
            ["request_id"], ["matching_requests.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "request_id",
            "weekday",
            "available_from",
            "available_until",
            name="uq_matching_slot",
        ),
    )
    # Mutual acceptance assigns the optional result group in the service.
    # The foreign key permits multiple proposals per group and clears the
    # reference on group deletion, preserving the proposal and its JSON spec.
    op.create_table(
        "match_proposals",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column(
            "group_spec", postgresql.JSONB(astext_type=sa.Text()), nullable=False
        ),
        sa.Column("group_id", sa.Uuid(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "status IN ('pending','completed','declined','expired','cancelled')",
            name="ck_proposal_status",
        ),
        sa.CheckConstraint("expires_at > created_at", name="ck_proposal_expiry"),
        sa.ForeignKeyConstraint(["group_id"], ["groups.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_proposal_expiry", "match_proposals", ["status", "expires_at"], unique=False
    )
    # The composite key permits one row per proposal and request. The service
    # creates two participants and snapshots their preference versions for
    # stale-decision checks and repeat-pair suppression.
    op.create_table(
        "match_proposal_participants",
        sa.Column("proposal_id", sa.Uuid(), nullable=False),
        sa.Column("request_id", sa.Uuid(), nullable=False),
        sa.Column("preference_version", sa.Integer(), nullable=False),
        sa.Column("decision", sa.String(length=20), nullable=False),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "active", sa.Boolean(), server_default=sa.text("true"), nullable=False
        ),
        sa.CheckConstraint(
            "decision IN ('pending','accepted','declined')",
            name="ck_participant_decision",
        ),
        sa.ForeignKeyConstraint(
            ["proposal_id"], ["match_proposals.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["request_id"], ["matching_requests.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("proposal_id", "request_id"),
    )
    # The partial unique index reserves at most one active row per request.
    # Services synchronize active flags with proposal status and retain the
    # inactive decision history.
    op.create_index(
        "uq_active_proposal_request",
        "match_proposal_participants",
        ["request_id"],
        unique=True,
        postgresql_where=sa.text("active"),
    )
    # The globally unique key backs conflict suppression for staged notices.
    # The service derives it from proposal, recipient and kind. The identifiers
    # inside the JSON payload have no foreign keys.
    op.create_table(
        "notifications",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("kind", sa.String(length=50), nullable=False),
        sa.Column("payload", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("deduplication_key", sa.String(length=200), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("read_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("deduplication_key"),
    )
    op.create_index(
        "ix_notifications_user_created",
        "notifications",
        ["user_id", "created_at"],
        unique=False,
    )
    # Endpoints are globally unique. The owner index supports staging per
    # recipient, and the registration service checks ownership on key rotation.
    op.create_table(
        "push_subscriptions",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("endpoint", sa.Text(), nullable=False),
        sa.Column("p256dh", sa.Text(), nullable=False),
        sa.Column("auth", sa.Text(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("endpoint"),
    )
    op.create_index(
        op.f("ix_push_subscriptions_user_id"),
        "push_subscriptions",
        ["user_id"],
        unique=False,
    )
    # Delivery staging deduplicates per notification, channel and destination.
    # The worker checks that a push subscription belongs to the recipient.
    # Deleting a subscription cascades to its deliveries, including history.
    op.create_table(
        "notification_deliveries",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("notification_id", sa.Uuid(), nullable=False),
        sa.Column("channel", sa.String(length=20), nullable=False),
        sa.Column("destination_key", sa.String(length=255), nullable=False),
        sa.Column("subscription_id", sa.Uuid(), nullable=True),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column("attempts", sa.Integer(), server_default="0", nullable=False),
        sa.Column(
            "next_attempt_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("delivered_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.CheckConstraint("attempts >= 0", name="ck_delivery_attempts"),
        sa.ForeignKeyConstraint(
            ["notification_id"], ["notifications.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["subscription_id"], ["push_subscriptions.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "notification_id",
            "channel",
            "destination_key",
            name="uq_notification_delivery",
        ),
    )
    # The retry index supports status and due-time filtering. The worker claims
    # rows with SKIP LOCKED and uses next_attempt_at as the claim deadline.
    # A unique staged row can still be sent again after a lease expires.
    op.create_index(
        "ix_delivery_retry",
        "notification_deliveries",
        ["status", "next_attempt_at"],
        unique=False,
    )


def downgrade() -> None:
    # Drop child tables before the requests, proposals and delivery targets
    # they reference. All seven tables' records are lost, including decision
    # and delivery history. Users, groups and memberships are left in place.
    op.drop_index("ix_delivery_retry", table_name="notification_deliveries")
    op.drop_table("notification_deliveries")
    op.drop_index(
        op.f("ix_push_subscriptions_user_id"), table_name="push_subscriptions"
    )
    op.drop_table("push_subscriptions")
    op.drop_index("ix_notifications_user_created", table_name="notifications")
    op.drop_table("notifications")
    op.drop_index(
        "uq_active_proposal_request",
        table_name="match_proposal_participants",
        postgresql_where=sa.text("active"),
    )
    op.drop_table("match_proposal_participants")
    op.drop_index("ix_proposal_expiry", table_name="match_proposals")
    op.drop_table("match_proposals")
    op.drop_table("matching_availability_slots")
    op.drop_index("ix_matching_candidates", table_name="matching_requests")
    op.drop_table("matching_requests")
