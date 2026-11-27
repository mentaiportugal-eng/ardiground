"""evaluations: trial organizations with an end date and limits, and daily usage counters

Revision ID: 0013
Revises: 0012
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0013"
down_revision: str | Sequence[str] | None = "0012"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("organizations", sa.Column("trial_ends_at", sa.DateTime(timezone=True)))
    op.add_column(
        "organizations",
        sa.Column("trial_downloads", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.add_column("organizations", sa.Column("trial_daily_lookups", sa.Integer()))
    op.add_column("organizations", sa.Column("trial_ai_daily_tokens", sa.Integer()))
    op.create_table(
        "usage_counters",
        sa.Column(
            "user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("day", sa.Date(), primary_key=True),
        sa.Column("kind", sa.String(16), primary_key=True),
        sa.Column(
            "organization_id",
            sa.Uuid(),
            sa.ForeignKey("organizations.id", ondelete="CASCADE"),
        ),
        sa.Column("count", sa.Integer(), nullable=False, server_default="0"),
    )
    op.create_index("ix_usage_counters_organization_day", "usage_counters", ["organization_id", "day"])


def downgrade() -> None:
    op.drop_index("ix_usage_counters_organization_day", table_name="usage_counters")
    op.drop_table("usage_counters")
    op.drop_column("organizations", "trial_ai_daily_tokens")
    op.drop_column("organizations", "trial_daily_lookups")
    op.drop_column("organizations", "trial_downloads")
    op.drop_column("organizations", "trial_ends_at")
