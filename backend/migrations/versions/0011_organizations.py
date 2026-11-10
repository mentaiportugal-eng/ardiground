"""plans, organizations (enterprise accounts), members and join links

Revision ID: 0011
Revises: 0010
"""

import uuid
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0011"
down_revision: str | Sequence[str] | None = "0010"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# The starting plans. Admins can edit them, and add more, in the backoffice.
PLANS = [
    {
        "code": "individual",
        "name": "Individual",
        "description": "For one person.",
        "kind": "individual",
        "is_custom": False,
        "sort_order": 0,
        "max_members": 1,
        "ai_daily_tokens_per_member": None,  # the server default
    },
    {
        "code": "team",
        "name": "Team",
        "description": "For a small team or a class.",
        "kind": "enterprise",
        "is_custom": False,
        "sort_order": 10,
        "max_members": 10,
        "ai_daily_tokens_per_member": 600_000,
    },
    {
        "code": "business",
        "name": "Business",
        "description": "For a company or a school.",
        "kind": "enterprise",
        "is_custom": False,
        "sort_order": 20,
        "max_members": 50,
        "ai_daily_tokens_per_member": 1_000_000,
    },
    {
        "code": "enterprise-custom",
        "name": "Enterprise Custom",
        "description": "Limits agreed with the Ardiground team.",
        "kind": "enterprise",
        "is_custom": True,
        "sort_order": 30,
        "max_members": 10,
        "ai_daily_tokens_per_member": 600_000,
    },
]


def upgrade() -> None:
    plans = op.create_table(
        "plans",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("code", sa.String(length=40), nullable=False),
        sa.Column("name", sa.String(length=80), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("is_custom", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("self_serve", sa.Boolean(), server_default=sa.true(), nullable=False),
        sa.Column("active", sa.Boolean(), server_default=sa.true(), nullable=False),
        sa.Column("sort_order", sa.Integer(), server_default="0", nullable=False),
        sa.Column("max_members", sa.Integer(), nullable=True),
        sa.Column("ai_daily_tokens_per_member", sa.Integer(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("kind IN ('individual', 'enterprise')", name=op.f("ck_plans_kind")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_plans")),
        sa.UniqueConstraint("code", name=op.f("uq_plans_code")),
    )
    op.bulk_insert(plans, [{"id": uuid.uuid4(), **plan} for plan in PLANS])

    op.create_table(
        "organizations",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("website", sa.String(length=300), nullable=True),
        sa.Column("size", sa.String(length=16), nullable=True),
        sa.Column("country", sa.String(length=80), nullable=True),
        sa.Column("plan_id", sa.Uuid(), nullable=False),
        sa.Column("custom_limits", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("custom_requested_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_by_id", sa.Uuid(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint(
            "size IS NULL OR size IN ('1-10', '11-50', '51-200', '201-1000', '1000+')",
            name=op.f("ck_organizations_size"),
        ),
        sa.ForeignKeyConstraint(
            ["created_by_id"],
            ["users.id"],
            name=op.f("fk_organizations_created_by_id_users"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["plan_id"],
            ["plans.id"],
            name=op.f("fk_organizations_plan_id_plans"),
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_organizations")),
    )
    op.create_table(
        "organization_members",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("role", sa.String(length=16), nullable=False),
        sa.Column(
            "joined_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint(
            "role IN ('owner', 'admin', 'member')", name=op.f("ck_organization_members_role")
        ),
        sa.ForeignKeyConstraint(
            ["organization_id"],
            ["organizations.id"],
            name=op.f("fk_organization_members_organization_id_organizations"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_organization_members_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_organization_members")),
        sa.UniqueConstraint("user_id", name=op.f("uq_organization_members_user_id")),
    )
    op.create_index(
        op.f("ix_organization_members_organization_id"),
        "organization_members",
        ["organization_id"],
    )
    op.create_table(
        "organization_invites",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("role", sa.String(length=16), nullable=False),
        sa.Column("created_by_id", sa.Uuid(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("uses", sa.Integer(), server_default="0", nullable=False),
        sa.CheckConstraint(
            "role IN ('admin', 'member')", name=op.f("ck_organization_invites_role")
        ),
        sa.ForeignKeyConstraint(
            ["created_by_id"],
            ["users.id"],
            name=op.f("fk_organization_invites_created_by_id_users"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["organization_id"],
            ["organizations.id"],
            name=op.f("fk_organization_invites_organization_id_organizations"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_organization_invites")),
        sa.UniqueConstraint("token_hash", name=op.f("uq_organization_invites_token_hash")),
    )
    op.create_index(
        op.f("ix_organization_invites_organization_id"),
        "organization_invites",
        ["organization_id"],
    )
    # New people choose Individual or Enterprise once; everyone already here counts as having
    # chosen Individual, so nobody is interrupted.
    op.add_column(
        "users", sa.Column("account_chosen_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.execute("UPDATE users SET account_chosen_at = now()")


def downgrade() -> None:
    op.drop_column("users", "account_chosen_at")
    op.drop_index(op.f("ix_organization_invites_organization_id"), table_name="organization_invites")
    op.drop_table("organization_invites")
    op.drop_index(op.f("ix_organization_members_organization_id"), table_name="organization_members")
    op.drop_table("organization_members")
    op.drop_table("organizations")
    op.drop_table("plans")
