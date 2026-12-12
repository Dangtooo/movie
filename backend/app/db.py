import uuid
from datetime import datetime, timezone
from sqlalchemy import (create_engine, String, Integer, Float, Boolean, DateTime,
                        ForeignKey, ForeignKeyConstraint, CheckConstraint, UniqueConstraint, Index, BigInteger, JSON, Text, false, true)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, sessionmaker
from .config import settings


def now():
    return datetime.now(timezone.utc)


class Base(DeclarativeBase):
    pass


class ViewerProfile(Base):
    __tablename__ = "viewer_profiles"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    retired: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Account(Base):
    __tablename__ = "accounts"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    email: Mapped[str] = mapped_column(String(254), unique=True)
    name: Mapped[str] = mapped_column(String(60))
    password_hash: Mapped[str] = mapped_column(String(255))
    profile_id: Mapped[str] = mapped_column(ForeignKey("viewer_profiles.id", ondelete="CASCADE"), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class AccountSession(Base):
    __tablename__ = "account_sessions"
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class AuthRate(Base):
    __tablename__ = "auth_rate_limits"
    bucket: Mapped[str] = mapped_column(String(64), primary_key=True)
    window: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    hits: Mapped[int] = mapped_column(Integer, default=1)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)


class Movie(Base):
    __tablename__ = "movies"
    id: Mapped[int] = mapped_column(primary_key=True)
    source_id: Mapped[str | None] = mapped_column(String(100))
    slug: Mapped[str] = mapped_column(String(300), unique=True)
    name: Mapped[str] = mapped_column(String(500))
    poster_url: Mapped[str] = mapped_column(String(2000), default="")
    year: Mapped[int | None] = mapped_column(Integer)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class CatalogState(Base):
    __tablename__ = "catalog_state"
    key: Mapped[str] = mapped_column(String(30), primary_key=True)
    generation: Mapped[str] = mapped_column(String(36))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    stats: Mapped[dict] = mapped_column(JSON, default=dict)


class CatalogCache(Base):
    __tablename__ = "catalog_cache"
    __table_args__ = (Index("ix_catalog_cache_lookup", "provider", "cache_key", "updated_at"),)
    generation: Mapped[str] = mapped_column(String(36), primary_key=True)
    provider: Mapped[str] = mapped_column(String(16), primary_key=True)
    cache_key: Mapped[str] = mapped_column(String(340), primary_key=True)
    payload: Mapped[dict] = mapped_column(JSON)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class CatalogEntry(Base):
    __tablename__ = "catalog_entries"
    __table_args__ = (
        Index("ix_catalog_public", "generation", "public_slug"),
        Index("ix_catalog_listing", "generation", "included", "modified_at"),
        Index("ix_catalog_type_year", "generation", "included", "movie_type", "year"),
    )
    generation: Mapped[str] = mapped_column(String(36), primary_key=True)
    provider: Mapped[str] = mapped_column(String(16), primary_key=True)
    source_slug: Mapped[str] = mapped_column(String(300), primary_key=True)
    public_slug: Mapped[str] = mapped_column(String(300))
    included: Mapped[bool] = mapped_column(Boolean)
    payload: Mapped[dict] = mapped_column(JSON)
    search_text: Mapped[str] = mapped_column(Text)
    movie_type: Mapped[str] = mapped_column(String(30))
    year: Mapped[int | None] = mapped_column(Integer)
    categories: Mapped[str] = mapped_column(Text)
    countries: Mapped[str] = mapped_column(Text)
    modified_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class SourceItem(Base):
    __tablename__ = "source_items"
    __table_args__ = (
        CheckConstraint("provider IN ('kk','nc')", name="ck_source_provider"),
        CheckConstraint("status IN ('pending','included','duplicate','ambiguous')", name="ck_source_status"),
        Index("ix_source_tmdb", "provider", "tmdb_type", "tmdb_id", "season"),
        Index("ix_source_imdb", "provider", "imdb_id", "season"),
        Index("ix_source_slug_year", "provider", "norm_slug", "year", "season"),
        Index("ix_source_title_year", "provider", "norm_title", "year", "season"),
        Index("ix_source_origin_year", "provider", "norm_origin_title", "year", "season"),
        Index("ix_source_work", "provider", "status", "slug"),
        Index("ix_source_dirty", "dirty", "provider", "slug"),
        Index("ix_source_tmdb_work", "tmdb_status", "provider", "slug"),
        Index("ix_source_canonical", "tmdb_ref_type", "tmdb_ref_id", "tmdb_ref_season"),
    )
    provider: Mapped[str] = mapped_column(String(16), primary_key=True)
    slug: Mapped[str] = mapped_column(String(300), primary_key=True)
    modified: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    payload: Mapped[dict] = mapped_column(JSON)
    kind: Mapped[str] = mapped_column(String(10), default="")
    tmdb_type: Mapped[str] = mapped_column(String(10), default="")
    tmdb_id: Mapped[str] = mapped_column(String(100), default="")
    imdb_id: Mapped[str] = mapped_column(String(100), default="")
    season: Mapped[int | None] = mapped_column(Integer)
    year: Mapped[int | None] = mapped_column(Integer)
    norm_slug: Mapped[str] = mapped_column(String(500))
    norm_title: Mapped[str] = mapped_column(String(1000))
    norm_origin_title: Mapped[str] = mapped_column(String(1000))
    sequel: Mapped[int | None] = mapped_column(Integer)
    matched_to: Mapped[str | None] = mapped_column(String(300))
    match_method: Mapped[str | None] = mapped_column(String(20))
    status: Mapped[str] = mapped_column(String(20), default="pending")
    first_seen: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    last_seen: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    present: Mapped[bool] = mapped_column(Boolean, default=True, server_default=true())
    dirty: Mapped[bool] = mapped_column(Boolean, default=True, server_default=true())
    detail_attempted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    tmdb_ref_type: Mapped[str | None] = mapped_column(String(10))
    tmdb_ref_id: Mapped[str | None] = mapped_column(String(100))
    tmdb_ref_season: Mapped[int | None] = mapped_column(Integer)
    tmdb_status: Mapped[str] = mapped_column(String(20), default="pending", server_default="pending")
    tmdb_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    tmdb_method: Mapped[str | None] = mapped_column(String(20))


class TmdbItem(Base):
    __tablename__ = "tmdb_items"
    media_type: Mapped[str] = mapped_column(String(10), primary_key=True)
    tmdb_id: Mapped[str] = mapped_column(String(100), primary_key=True)
    season: Mapped[int] = mapped_column(Integer, primary_key=True)
    payload: Mapped[dict] = mapped_column(JSON)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class TmdbLookup(Base):
    __tablename__ = "tmdb_lookups"
    cache_key: Mapped[str] = mapped_column(String(64), primary_key=True)
    payload: Mapped[dict] = mapped_column(JSON)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class SourceTitle(Base):
    """Alternative original titles, so SQL and MovieMatcher share slash-alias semantics."""
    __tablename__ = "source_titles"
    __table_args__ = (
        ForeignKeyConstraint(["provider", "slug"], ["source_items.provider", "source_items.slug"], ondelete="CASCADE"),
        Index("ix_source_title_lookup", "title", "provider", "slug"),
    )
    provider: Mapped[str] = mapped_column(String(16), primary_key=True)
    slug: Mapped[str] = mapped_column(String(300), primary_key=True)
    title: Mapped[str] = mapped_column(String(1000), primary_key=True)


class Favorite(Base):
    __tablename__ = "favorites"
    __table_args__ = (UniqueConstraint("profile_id", "movie_id", name="uq_favorite"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    profile_id: Mapped[str] = mapped_column(ForeignKey("viewer_profiles.id", ondelete="CASCADE"), index=True)
    movie_id: Mapped[int] = mapped_column(ForeignKey("movies.id", ondelete="CASCADE"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class WatchProgress(Base):
    __tablename__ = "watch_progress"
    __table_args__ = (
        UniqueConstraint("profile_id", "movie_id", "server", "episode_slug", name="uq_progress"),
        Index("ix_continue", "profile_id", "completed", "updated_at"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    profile_id: Mapped[str] = mapped_column(ForeignKey("viewer_profiles.id", ondelete="CASCADE"))
    movie_id: Mapped[int] = mapped_column(ForeignKey("movies.id", ondelete="CASCADE"))
    server: Mapped[str] = mapped_column(String(300))
    episode_slug: Mapped[str] = mapped_column(String(300))
    episode_name: Mapped[str] = mapped_column(String(300))
    event_version: Mapped[int] = mapped_column(BigInteger, default=0, server_default="0")
    position: Mapped[float] = mapped_column(Float, default=0)
    duration: Mapped[float] = mapped_column(Float, default=0)
    completed: Mapped[bool] = mapped_column(Boolean, default=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


engine = create_engine(settings.database_url, pool_pre_ping=True)
SessionLocal = sessionmaker(engine, expire_on_commit=False)


def get_db():
    with SessionLocal() as session:
        yield session


def insert_for(db, model):
    if db.bind.dialect.name == "postgresql":
        from sqlalchemy.dialects.postgresql import insert
    else:  # SQLite is used only by isolated tests.
        from sqlalchemy.dialects.sqlite import insert
    return insert(model)


def store_movie(db, detail):
    values = {k: getattr(detail, k) for k in ("source_id", "slug", "name", "poster_url", "year")}
    values["updated_at"] = now()
    stmt = insert_for(db, Movie).values(**values)
    db.execute(stmt.on_conflict_do_update(index_elements=["slug"], set_=values))
    from sqlalchemy import select
    return db.scalar(select(Movie).where(Movie.slug == detail.slug))
