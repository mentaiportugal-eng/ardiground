"""firmware builds, proposal reports and the generating draft state

Revision ID: 0004
Revises: 0003
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0004"
down_revision: str | Sequence[str] | None = "0003"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_OLD = (
    "status IN ('created', 'needs_clarification', 'analyzed', 'proposed', "
    "'recommendation_failed', 'confirmed')"
)
_NEW = (
    "status IN ('created', 'needs_clarification', 'analyzed', 'proposed', "
    "'recommendation_failed', 'generating', 'confirmed')"
)


def upgrade() -> None:
    op.drop_constraint(op.f("ck_ai_project_drafts_status"), "ai_project_drafts", type_="check")
    op.create_check_constraint(op.f("ck_ai_project_drafts_status"), "ai_project_drafts", _NEW)
    op.add_column(
        "ai_assistant_proposals",
        sa.Column("firmware_report", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    )
    op.add_column(
        "ai_assistant_proposals",
        sa.Column("compile_result", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    )
    op.create_table(
        "firmware_builds",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("project_id", sa.Uuid(), nullable=False),
        sa.Column("source_hash", sa.String(length=64), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("output", sa.Text(), nullable=False),
        sa.Column("size", sa.Text(), nullable=True),
        sa.Column("fqbn", sa.String(length=80), nullable=True),
        sa.Column("hex", sa.Text(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint(
            "status IN ('passed', 'failed')", name=op.f("ck_firmware_builds_status")
        ),
        sa.ForeignKeyConstraint(
            ["project_id"],
            ["projects.id"],
            name=op.f("fk_firmware_builds_project_id_projects"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_firmware_builds")),
    )
    op.create_index(
        "ix_firmware_builds_project_created", "firmware_builds", ["project_id", "created_at"]
    )


def downgrade() -> None:
    op.drop_index("ix_firmware_builds_project_created", table_name="firmware_builds")
    op.drop_table("firmware_builds")
    op.drop_column("ai_assistant_proposals", "compile_result")
    op.drop_column("ai_assistant_proposals", "firmware_report")
    op.drop_constraint(op.f("ck_ai_project_drafts_status"), "ai_project_drafts", type_="check")
    op.create_check_constraint(op.f("ck_ai_project_drafts_status"), "ai_project_drafts", _OLD)
