"""hardware knowledge base: taxonomy, provenance, ingestion, community submissions

Revision ID: 0006
Revises: 0005
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0006"
down_revision: str | Sequence[str] | None = "0005"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

JSONB = postgresql.JSONB(astext_type=sa.Text())
_STATUSES = (
    "verification_status IN ('verified_manufacturer', 'verified_datasheet', 'community', "
    "'pending_review', 'incomplete', 'deprecated')"
)
_SEARCH = (
    "to_tsvector('simple'::regconfig, coalesce(name, '') || ' ' || coalesce(model, '') || ' ' || "
    "coalesce(manufacturer, '') || ' ' || coalesce(category, '') || ' ' || coalesce(family, '') "
    "|| ' ' || coalesce(sku, '') || ' ' || coalesce(interfaces_text, '') || ' ' || "
    "coalesce(description, ''))"
)


def _timestamp(name: str) -> sa.Column:
    return sa.Column(name, sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False)


def upgrade() -> None:
    op.create_table(
        "manufacturers",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("slug", sa.String(80), nullable=False, unique=True),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("website", sa.String(2048)),
    )
    op.create_table(
        "hardware_categories",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("slug", sa.String(60), nullable=False, unique=True),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("parent_id", sa.Uuid(), sa.ForeignKey("hardware_categories.id", ondelete="CASCADE"), index=True),
        sa.Column("position", sa.Integer(), nullable=False, server_default="0"),
    )
    op.drop_constraint(op.f("ck_components_verification_status"), "components", type_="check")
    op.alter_column("components", "verification_status", type_=sa.String(24))
    op.execute(
        "UPDATE components SET verification_status = CASE verification_status "
        "WHEN 'verified' THEN 'verified_datasheet' WHEN 'partial' THEN 'incomplete' "
        "ELSE 'pending_review' END"
    )
    op.create_check_constraint(op.f("ck_components_verification_status"), "components", _STATUSES)
    additions: list[sa.Column] = [
        sa.Column("manufacturer_id", sa.Uuid(), sa.ForeignKey("manufacturers.id", ondelete="SET NULL")),
        sa.Column("category_id", sa.Uuid(), sa.ForeignKey("hardware_categories.id", ondelete="SET NULL")),
        sa.Column("family", sa.String(60)),
        sa.Column("architecture", sa.String(40)),
        sa.Column("product_status", sa.String(16), nullable=False, server_default="unknown"),
        sa.Column("revision", sa.String(40), nullable=False, server_default=""),
        sa.Column("sku", sa.String(60)),
        sa.Column("published_on", sa.Date()),
        sa.Column("external_key", sa.String(160), unique=True),
        sa.Column("content_hash", sa.String(64)),
        sa.Column("interfaces_text", sa.String(255), nullable=False, server_default=""),
        sa.Column("operating_v_min", sa.Numeric(8, 3)),
        sa.Column("operating_v_max", sa.Numeric(8, 3)),
        sa.Column("gpio_count", sa.Integer()),
        sa.Column("highlights", JSONB, nullable=False, server_default="[]"),
        sa.Column("engineering_ready", sa.Boolean(), nullable=False, server_default="false"),
        sa.Column("has_datasheet", sa.Boolean(), nullable=False, server_default="false"),
        sa.Column("has_cad", sa.Boolean(), nullable=False, server_default="false"),
        sa.Column("has_docs", sa.Boolean(), nullable=False, server_default="false"),
    ]
    for column in additions:
        op.add_column("components", column)
    op.execute(f"ALTER TABLE components ADD COLUMN search_vector tsvector GENERATED ALWAYS AS ({_SEARCH}) STORED")
    op.create_index("ix_components_search", "components", ["search_vector"], postgresql_using="gin")
    for name in ("manufacturer_id", "category_id", "family", "architecture", "engineering_ready", "gpio_count"):
        op.create_index(f"ix_components_{name}", "components", [name])
    op.create_index("ix_components_voltage", "components", ["operating_v_min", "operating_v_max"])
    op.create_index(
        "uq_components_maker_model_revision",
        "components",
        ["manufacturer_id", "model", "revision"],
        unique=True,
        postgresql_where=sa.text("manufacturer_id IS NOT NULL"),
    )
    op.add_column("component_sources", sa.Column("license", sa.String(64)))
    op.add_column("component_sources", sa.Column("retrieved_on", sa.Date()))
    for column in (
        sa.Column("gpio", sa.Integer()),
        sa.Column("direction", sa.String(16)),
        sa.Column("adc", sa.Boolean()),
        sa.Column("pwm", sa.Boolean()),
        sa.Column("interrupt", sa.Boolean()),
        sa.Column("restrictions", sa.Text()),
    ):
        op.add_column("component_pins", column)
    op.create_table(
        "component_interfaces",
        sa.Column("component_id", sa.Uuid(), sa.ForeignKey("components.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("interface", sa.String(24), primary_key=True, index=True),
    )
    op.create_table(
        "component_assets",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("component_id", sa.Uuid(), sa.ForeignKey("components.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("kind", sa.String(24), nullable=False),
        sa.Column("title", sa.String(255), nullable=False),
        sa.Column("url", sa.String(2048), nullable=False),
        sa.Column("license", sa.String(64)),
    )
    op.create_table(
        "component_software",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("component_id", sa.Uuid(), sa.ForeignKey("components.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("kind", sa.String(24), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("version", sa.String(40)),
    )
    op.create_table(
        "hardware_import_runs",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("source", sa.String(60), nullable=False, index=True),
        sa.Column("license", sa.String(64), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("created", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("updated", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("unchanged", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("rejected", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("errors", JSONB, nullable=False, server_default="[]"),
        _timestamp("started_at"),
        sa.Column("finished_at", sa.DateTime(timezone=True)),
    )
    op.create_table(
        "hardware_submissions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("kind", sa.String(24), nullable=False),
        sa.Column("component_slug", sa.String(80)),
        sa.Column("title", sa.String(160), nullable=False),
        sa.Column("details", sa.Text(), nullable=False),
        sa.Column("source_url", sa.String(2048), nullable=False),
        sa.Column("payload", JSONB, nullable=False, server_default="{}"),
        sa.Column("status", sa.String(16), nullable=False, server_default="pending", index=True),
        sa.Column("reviewer_note", sa.Text(), nullable=False, server_default=""),
        sa.Column("reviewed_by_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        _timestamp("created_at"),
        sa.Column("reviewed_at", sa.DateTime(timezone=True)),
    )


def downgrade() -> None:
    op.drop_table("hardware_submissions")
    op.drop_table("hardware_import_runs")
    op.drop_table("component_software")
    op.drop_table("component_assets")
    op.drop_table("component_interfaces")
    for name in ("gpio", "direction", "adc", "pwm", "interrupt", "restrictions"):
        op.drop_column("component_pins", name)
    op.drop_column("component_sources", "retrieved_on")
    op.drop_column("component_sources", "license")
    op.drop_index("uq_components_maker_model_revision", table_name="components")
    op.drop_index("ix_components_voltage", table_name="components")
    for name in ("manufacturer_id", "category_id", "family", "architecture", "engineering_ready", "gpio_count"):
        op.drop_index(f"ix_components_{name}", table_name="components")
    op.drop_index("ix_components_search", table_name="components")
    op.drop_column("components", "search_vector")
    for name in (
        "manufacturer_id", "category_id", "family", "architecture", "product_status", "revision",
        "sku", "published_on", "external_key", "content_hash", "interfaces_text",
        "operating_v_min", "operating_v_max", "gpio_count", "highlights", "engineering_ready",
        "has_datasheet", "has_cad", "has_docs",
    ):
        op.drop_column("components", name)
    op.drop_constraint(op.f("ck_components_verification_status"), "components", type_="check")
    op.execute(
        "UPDATE components SET verification_status = CASE verification_status "
        "WHEN 'verified_manufacturer' THEN 'verified' WHEN 'verified_datasheet' THEN 'verified' "
        "WHEN 'incomplete' THEN 'partial' ELSE 'unverified' END"
    )
    op.alter_column("components", "verification_status", type_=sa.String(16))
    op.create_check_constraint(
        op.f("ck_components_verification_status"),
        "components",
        "verification_status IN ('verified', 'partial', 'unverified')",
    )
    op.drop_table("hardware_categories")
    op.drop_table("manufacturers")
