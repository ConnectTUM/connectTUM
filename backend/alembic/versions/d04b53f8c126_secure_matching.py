"""Restrict matching and notification tables to backend access.

Revision ID: d04b53f8c126
Revises: c93a42e7b015
"""

from alembic import op

revision = "d04b53f8c126"
down_revision = "c93a42e7b015"
branch_labels = None
depends_on = None

TABLES = (
    "matching_requests",
    "matching_availability_slots",
    "match_proposals",
    "match_proposal_participants",
    "notifications",
    "push_subscriptions",
    "notification_deliveries",
)


def upgrade() -> None:
    for table in TABLES:
        op.execute(f"ALTER TABLE public.{table} ENABLE ROW LEVEL SECURITY")
        op.execute(
            f"REVOKE ALL PRIVILEGES ON TABLE public.{table} "
            "FROM PUBLIC, anon, authenticated, service_role"
        )


def downgrade() -> None:
    # Preserve security restrictions even when reverting this revision.
    # The preceding migration's downgrade removes these tables entirely.
    pass
