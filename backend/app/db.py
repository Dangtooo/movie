import uuid
from datetime import datetime, timezone
from sqlalchemy import (create_engine, String, Integer, Float, Boolean, DateTime,
                        ForeignKey, UniqueConstraint, Index, BigInteger, JSON, Text, false)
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
