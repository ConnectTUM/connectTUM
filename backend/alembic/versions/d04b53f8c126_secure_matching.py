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
    # Apply RLS to the seven public tables created by the preceding revision.
    # The revocation covers anon and authenticated as in the initial revision
    # and also covers PUBLIC and service_role. The initial tables and Alembic's
    # version table are outside this revision's scope.
    #
    # RLS governs row access for roles subject to it and denies it by default
    # without an applicable policy. This revision adds no policies and leaves
    # any existing FORCE ROW LEVEL SECURITY setting intact. Owners normally
    # bypass RLS. Superusers and BYPASSRLS roles also bypass it. Table grants
    # apply separately, including privileges inherited through memberships.
    for table in TABLES:
        op.execute(f"ALTER TABLE public.{table} ENABLE ROW LEVEL SECURITY")
        op.execute(
            f"REVOKE ALL PRIVILEGES ON TABLE public.{table} "
            "FROM PUBLIC, anon, authenticated, service_role"
        )


def downgrade() -> None:
    # Preserve security restrictions even when reverting this revision.
    # A database at c93a42e7b015 can therefore retain these restrictions after
    # downgrade. This function changes neither the tables nor their records.
    # The preceding migration's downgrade removes these tables entirely.
    pass
