"""Replace legacy study preferences; discard development study groups.

Revision ID: b82f31d6a904
Revises: 97cd27e5d63c
"""

from alembic import op
import sqlalchemy as sa

revision = "b82f31d6a904"
down_revision = "97cd27e5d63c"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Delete every study group and cascade to its memberships. The migration
    # leaves language groups in place and performs no preference backfill.
    op.execute("DELETE FROM groups WHERE type = 'study'")
    # Drop the old index and check before removing academic_goal. The new
    # check requires nonempty objectives, ambition and collaboration fields.
    # Online meetings require a null campus and physical formats need a campus.
    op.drop_index("ix_groups_study_match", table_name="groups")
    op.add_column(
        "groups",
        sa.Column("study_objectives", sa.ARRAY(sa.String(50)), nullable=True),
    )
    op.add_column("groups", sa.Column("academic_ambition", sa.String(50)))
    op.add_column("groups", sa.Column("collaboration_preference", sa.String(50)))
    op.add_column("groups", sa.Column("meeting_format", sa.String(20)))
    op.add_column("groups", sa.Column("campus", sa.String(50)))

    op.drop_constraint("ck_groups_study_fields", "groups", type_="check")
    op.drop_column("groups", "academic_goal")
    op.create_check_constraint(
        "ck_groups_study_fields",
        "groups",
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
    )

    op.create_index(
        "ix_groups_study_match", "groups", ["type", "course_key", "weekday"]
    )


def downgrade() -> None:
    # No lossless reverse mapping exists. Refuse downgrade if study groups exist.
    # Check before changing the schema. Restoring academic_goal and its index
    # recovers the old shape only. Deleted groups and memberships stay deleted,
    # and any new preference values on retained language rows are discarded.
    op.execute(
        "DO $$ BEGIN IF EXISTS (SELECT 1 FROM groups WHERE type = 'study') "
        "THEN RAISE EXCEPTION 'Cannot downgrade with study groups present'; "
        "END IF; END $$"
    )
    op.drop_index("ix_groups_study_match", table_name="groups")
    op.add_column("groups", sa.Column("academic_goal", sa.String(255)))
    op.drop_constraint("ck_groups_study_fields", "groups", type_="check")
    op.create_check_constraint(
        "ck_groups_study_fields",
        "groups",
        "type <> 'study' OR ("
        "course_key IS NOT NULL AND academic_goal IS NOT NULL "
        "AND weekday IS NOT NULL AND start_time IS NOT NULL "
        "AND end_time IS NOT NULL)",
    )
    op.drop_column("groups", "campus")
    op.drop_column("groups", "meeting_format")
    op.drop_column("groups", "collaboration_preference")
    op.drop_column("groups", "academic_ambition")
    op.drop_column("groups", "study_objectives")
    op.create_index(
        "ix_groups_study_match",
        "groups",
        ["type", "course_key", "academic_goal", "weekday"],
    )
