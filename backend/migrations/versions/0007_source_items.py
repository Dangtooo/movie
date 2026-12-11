"""Durable, metadata-only staging. Additive; never rebuild user/catalog tables."""
from alembic import op
import sqlalchemy as sa

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table("source_items",
        sa.Column("provider", sa.String(16), primary_key=True),
        sa.Column("slug", sa.String(300), primary_key=True),
        sa.Column("modified", sa.DateTime(timezone=True)),
        sa.Column("payload", sa.JSON(), nullable=False),
        *[sa.Column(k, sa.String(n), nullable=False) for k,n in (
            ("kind",10),("tmdb_type",10),("tmdb_id",100),("imdb_id",100),
            ("norm_slug",500),("norm_title",1000),("norm_origin_title",1000))],
        sa.Column("season", sa.Integer()),
        sa.Column("year", sa.Integer()),
        sa.Column("sequel", sa.Integer()),
        sa.Column("matched_to", sa.String(300)),
        sa.Column("match_method", sa.String(20)),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("first_seen", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_seen", sa.DateTime(timezone=True), nullable=False),
        sa.Column("present", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("dirty", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("detail_attempted_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint("provider IN ('kk','nc')", name="ck_source_provider"),
        sa.CheckConstraint("status IN ('pending','included','duplicate','ambiguous')", name="ck_source_status"))
    indexes = {
        "tmdb": ["provider","tmdb_type","tmdb_id","season"],
        "imdb": ["provider","imdb_id","season"],
        "slug_year": ["provider","norm_slug","year","season"],
        "title_year": ["provider","norm_title","year","season"],
        "origin_year": ["provider","norm_origin_title","year","season"],
        "work": ["provider","status","slug"], "dirty": ["dirty","provider","slug"]}
    for name,columns in indexes.items():
        op.create_index("ix_source_"+name,"source_items",columns)
    op.create_table("source_titles",
        sa.Column("provider", sa.String(16), primary_key=True),
        sa.Column("slug", sa.String(300), primary_key=True),
        sa.Column("title", sa.String(1000), primary_key=True),
        sa.ForeignKeyConstraint(["provider","slug"],["source_items.provider","source_items.slug"],ondelete="CASCADE"))
    op.create_index("ix_source_title_lookup","source_titles",["title","provider","slug"])
    if op.get_bind().dialect.name == "postgresql":
        roles = op.get_bind().execute(sa.text("SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated')")).scalars()
        roles = list(roles)
        for table in ("source_items","source_titles"):
            op.execute(f'ALTER TABLE "{table}" ENABLE ROW LEVEL SECURITY')
            op.execute(f'REVOKE ALL ON TABLE "{table}" FROM PUBLIC')
            for role in roles:
                op.execute(f'REVOKE ALL ON TABLE "{table}" FROM "{role}"')


def downgrade():
    op.drop_table("source_titles")
    op.drop_table("source_items")
