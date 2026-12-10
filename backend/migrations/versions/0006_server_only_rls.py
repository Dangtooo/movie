"""Keep Cinevo tables private when PostgreSQL is hosted on Supabase.

Only the server's owner connection is used. No Supabase Auth or browser Data API policies.
"""
from alembic import op
import sqlalchemy as sa

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None

TABLES = ("viewer_profiles", "accounts", "account_sessions", "auth_rate_limits", "movies",
          "catalog_state", "catalog_cache", "catalog_entries", "favorites", "watch_progress", "alembic_version")


def upgrade():
    if op.get_bind().dialect.name == "postgresql":
        roles = op.get_bind().execute(sa.text(
            "SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated')")).scalars().all()
        for table in TABLES:
            op.execute(f'ALTER TABLE "{table}" ENABLE ROW LEVEL SECURITY')
            op.execute(f'REVOKE ALL ON TABLE "{table}" FROM PUBLIC')
            for role in roles:
                op.execute(f'REVOKE ALL ON TABLE "{table}" FROM "{role}"')


def downgrade():
    if op.get_bind().dialect.name == "postgresql":
        for table in TABLES:
            op.execute(f'ALTER TABLE "{table}" DISABLE ROW LEVEL SECURITY')
