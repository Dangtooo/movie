"""Persist every fetched page/detail so interrupted imports can resume."""
from alembic import op
import sqlalchemy as sa
revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table("catalog_cache",
        sa.Column("generation", sa.String(36), primary_key=True),
        sa.Column("provider", sa.String(16), primary_key=True),
        sa.Column("cache_key", sa.String(340), primary_key=True),
        sa.Column("payload", sa.JSON(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False))
    op.create_index("ix_catalog_cache_lookup", "catalog_cache", ["provider", "cache_key", "updated_at"])


def downgrade():
    op.drop_table("catalog_cache")
