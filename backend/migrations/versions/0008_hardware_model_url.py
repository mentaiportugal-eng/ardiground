"""a hardware record can point at a realistic 3D model file

Revision ID: 0008
Revises: 0007
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0008"
down_revision: str | Sequence[str] | None = "0007"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("components", sa.Column("model_url", sa.String(length=2048), nullable=True))


def downgrade() -> None:
    op.drop_column("components", "model_url")
