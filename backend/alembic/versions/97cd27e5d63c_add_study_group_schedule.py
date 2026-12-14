"""add study group schedule

Revision ID: 97cd27e5d63c
Revises: acc9d755d68e
Create Date: 2026-12-02 14:21:59.463539

"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "97cd27e5d63c"
down_revision: Union[str, Sequence[str], None] = "acc9d755d68e"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    # Add a normalized course key, one weekly time window and optional creator
    # attribution to the existing group table. Language rows can omit these
    # fields. Deleting the creator clears the reference and preserves the group.
    op.add_column(
        "groups", sa.Column("course_key", sa.String(length=150), nullable=True)
    )
    op.add_column("groups", sa.Column("weekday", sa.SmallInteger(), nullable=True))
    op.add_column("groups", sa.Column("start_time", sa.Time(), nullable=True))
    op.add_column("groups", sa.Column("end_time", sa.Time(), nullable=True))
    op.add_column("groups", sa.Column("created_by", sa.Uuid(), nullable=True))

    op.create_foreign_key(
        "fk_groups_created_by_users",
        "groups",
        "users",
        ["created_by"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_check_constraint(
        "ck_groups_time_order", "groups", "start_time < end_time"
    )
    op.create_check_constraint("ck_groups_weekday", "groups", "weekday BETWEEN 1 AND 7")
    # The new columns start null and receive no backfill. Existing study rows
    # fail validation when this check requires a course key and schedule.
    op.create_check_constraint(
        "ck_groups_study_fields",
        "groups",
        "type <> 'study' OR ("
        "course_key IS NOT NULL AND academic_goal IS NOT NULL "
        "AND weekday IS NOT NULL AND start_time IS NOT NULL "
        "AND end_time IS NOT NULL)",
    )

    # This historical index includes academic_goal. The preference revision
    # replaces that field and rebuilds the index without it.
    op.create_index(
        "ix_groups_study_match",
        "groups",
        ["type", "course_key", "academic_goal", "weekday"],
    )


def downgrade() -> None:
    """Downgrade schema."""
    # Drop dependent constraints and the index first. Dropping the new columns
    # discards course keys, schedules and creator attribution on retained groups.
    op.drop_index("ix_groups_study_match", table_name="groups")
    op.drop_constraint("ck_groups_study_fields", "groups", type_="check")
    op.drop_constraint("ck_groups_weekday", "groups", type_="check")
    op.drop_constraint("ck_groups_time_order", "groups", type_="check")
    op.drop_constraint("fk_groups_created_by_users", "groups", type_="foreignkey")
    op.drop_column("groups", "created_by")
    op.drop_column("groups", "end_time")
    op.drop_column("groups", "start_time")
    op.drop_column("groups", "weekday")
    op.drop_column("groups", "course_key")
