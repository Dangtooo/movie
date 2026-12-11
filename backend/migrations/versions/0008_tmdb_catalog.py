"""TMDB canonical metadata, without changing any public source IDs."""
from alembic import op
import sqlalchemy as sa
revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None


def upgrade():
    for column in (
        sa.Column("tmdb_ref_type",sa.String(10)),sa.Column("tmdb_ref_id",sa.String(100)),
        sa.Column("tmdb_ref_season",sa.Integer()),
        sa.Column("tmdb_status",sa.String(20),nullable=False,server_default="pending"),
        sa.Column("tmdb_checked_at",sa.DateTime(timezone=True)),sa.Column("tmdb_method",sa.String(20))):
        op.add_column("source_items",column)
    op.create_index("ix_source_tmdb_work","source_items",["tmdb_status","provider","slug"])
    op.create_index("ix_source_canonical","source_items",["tmdb_ref_type","tmdb_ref_id","tmdb_ref_season"])
    op.create_table("tmdb_items",
        sa.Column("media_type",sa.String(10),primary_key=True),sa.Column("tmdb_id",sa.String(100),primary_key=True),
        sa.Column("season",sa.Integer(),primary_key=True),sa.Column("payload",sa.JSON(),nullable=False),
        sa.Column("updated_at",sa.DateTime(timezone=True),nullable=False))
    op.create_table("tmdb_lookups",sa.Column("cache_key",sa.String(64),primary_key=True),
        sa.Column("payload",sa.JSON(),nullable=False),sa.Column("updated_at",sa.DateTime(timezone=True),nullable=False))
    if op.get_bind().dialect.name=="postgresql":
        roles=list(op.get_bind().execute(sa.text("SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated')")).scalars())
        for table in ("tmdb_items","tmdb_lookups"):
            op.execute(f'ALTER TABLE "{table}" ENABLE ROW LEVEL SECURITY')
            op.execute(f'REVOKE ALL ON TABLE "{table}" FROM PUBLIC')
            for role in roles:op.execute(f'REVOKE ALL ON TABLE "{table}" FROM "{role}"')


def downgrade():
    op.drop_table("tmdb_lookups")
    op.drop_table("tmdb_items")
    op.drop_index("ix_source_canonical",table_name="source_items")
    op.drop_index("ix_source_tmdb_work",table_name="source_items")
    for name in ("tmdb_method","tmdb_checked_at","tmdb_status","tmdb_ref_season","tmdb_ref_id","tmdb_ref_type"):
        op.drop_column("source_items",name)
