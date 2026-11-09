"""each hardware record holds its own board geometry and says what 3D asset it has

Revision ID: 0007
Revises: 0006
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0007"
down_revision: str | Sequence[str] | None = "0006"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_ASSET_STATUSES = (
    "asset_status IN ('official', 'verified_recreated', 'approximate', 'not_available')"
)


def upgrade() -> None:
    op.add_column("components", sa.Column("mechanical", postgresql.JSONB(astext_type=sa.Text())))
    op.add_column(
        "components",
        sa.Column("asset_status", sa.String(24), nullable=False, server_default="not_available"),
    )
    op.create_check_constraint(op.f("ck_components_asset_status"), "components", _ASSET_STATUSES)
    # Until now only manufacturer imports could set this, and their CAD files are official.
    op.execute("UPDATE components SET asset_status = 'official' WHERE has_cad")


def downgrade() -> None:
    op.drop_constraint(op.f("ck_components_asset_status"), "components", type_="check")
    op.drop_column("components", "asset_status")
    op.drop_column("components", "mechanical")
