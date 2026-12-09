"""Guest profiles, minimal movie metadata, favorites and per-server progress."""
from alembic import op
import sqlalchemy as sa

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None


def upgrade():
    op.create_table("viewer_profiles",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False))
    op.create_table("movies",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("source_id", sa.String(100)),
        sa.Column("slug", sa.String(300), nullable=False, unique=True),
        sa.Column("name", sa.String(500), nullable=False),
        sa.Column("poster_url", sa.String(2000), nullable=False),
        sa.Column("year", sa.Integer),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False))
    op.create_table("favorites",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("profile_id", sa.String(36), sa.ForeignKey("viewer_profiles.id", ondelete="CASCADE"), nullable=False),
        sa.Column("movie_id", sa.Integer, sa.ForeignKey("movies.id", ondelete="CASCADE"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("profile_id", "movie_id", name="uq_favorite"))
    op.create_index("ix_favorites_profile_id", "favorites", ["profile_id"])
    op.create_table("watch_progress",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("profile_id", sa.String(36), sa.ForeignKey("viewer_profiles.id", ondelete="CASCADE"), nullable=False),
        sa.Column("movie_id", sa.Integer, sa.ForeignKey("movies.id", ondelete="CASCADE"), nullable=False),
        sa.Column("server", sa.String(300), nullable=False),
        sa.Column("episode_slug", sa.String(300), nullable=False),
        sa.Column("episode_name", sa.String(300), nullable=False),
        sa.Column("position", sa.Float, nullable=False),
        sa.Column("duration", sa.Float, nullable=False),
        sa.Column("completed", sa.Boolean, nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("profile_id", "movie_id", "server", "episode_slug", name="uq_progress"))
    op.create_index("ix_continue", "watch_progress", ["profile_id", "completed", "updated_at"])


def downgrade():
    op.drop_table("watch_progress")
    op.drop_table("favorites")
    op.drop_table("movies")
    op.drop_table("viewer_profiles")
