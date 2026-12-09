"""Atomic, persistent metadata snapshots for the unified catalog."""
from alembic import op
import sqlalchemy as sa

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table("catalog_state",
        sa.Column("key", sa.String(30), primary_key=True),
        sa.Column("generation", sa.String(36), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("stats", sa.JSON(), nullable=False))
    op.create_table("catalog_entries",
        sa.Column("generation", sa.String(36), primary_key=True),
        sa.Column("provider", sa.String(16), primary_key=True),
        sa.Column("source_slug", sa.String(300), primary_key=True),
        sa.Column("public_slug", sa.String(300), nullable=False),
        sa.Column("included", sa.Boolean(), nullable=False),
        sa.Column("payload", sa.JSON(), nullable=False),
        sa.Column("search_text", sa.Text(), nullable=False),
        sa.Column("movie_type", sa.String(30), nullable=False),
        sa.Column("year", sa.Integer()),
        sa.Column("categories", sa.Text(), nullable=False),
        sa.Column("countries", sa.Text(), nullable=False),
        sa.Column("modified_at", sa.DateTime(timezone=True), nullable=False))
    op.create_index("ix_catalog_public", "catalog_entries", ["generation", "public_slug"])
    op.create_index("ix_catalog_listing", "catalog_entries", ["generation", "included", "modified_at"])
    op.create_index("ix_catalog_type_year", "catalog_entries", ["generation", "included", "movie_type", "year"])


def downgrade():
    op.drop_table("catalog_entries")
    op.drop_table("catalog_state")
