from contextlib import asynccontextmanager, suppress
import asyncio
import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, FastAPI, Depends, Request, Response, HTTPException, Query, Path
from sqlalchemy import select, delete, func, text
from sqlalchemy.orm import Session

from .config import settings
from .db import (get_db, ViewerProfile, Movie, Favorite, WatchProgress, insert_for, store_movie, now, engine)
from .kkphim import KKPhimClient
from .nguonc import NguonCClient
from .catalog import CatalogStore, UnifiedCatalog
from .movie_info import movie_info, with_hero_info, remember_verified
from .catalog_sync import background_sync
from .db import SessionLocal
from .schemas import MovieArtwork, MovieList, MovieDetail, ProgressInput
from .auth import router as auth_router, resolve_viewer, require_account


@asynccontextmanager
async def lifespan(app):
    if settings.personal_only:
        try:yield
        finally:engine.dispose()
        return
    client = KKPhimClient(settings.kkphim_base_url)
    secondary = NguonCClient(settings.nguonc_base_url)
    app.state.kk = client
    app.state.catalog = UnifiedCatalog(client, secondary, CatalogStore(SessionLocal))
    task = asyncio.create_task(background_sync(app.state.catalog, settings.catalog_refresh_seconds)) if settings.catalog_autosync and settings.catalog_ingest_in_web else None
    try:
        yield
    finally:
        if task:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task
        await asyncio.gather(client.close(), secondary.close())
        engine.dispose()


app = FastAPI(title="Cinevo · API", lifespan=lifespan)
app.include_router(auth_router)
protected = APIRouter(dependencies=[Depends(require_account)])


from fastapi.exceptions import RequestValidationError
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.responses import JSONResponse


@app.exception_handler(RequestValidationError)
async def validation_error(request, exc):
    if request.url.path.startswith("/api/auth/"):
        # Never reflect a submitted password in validation error JSON.
        return JSONResponse({"detail": "Thông tin chưa hợp lệ. Kiểm tra email, tên và độ dài mật khẩu."}, status_code=422)
    return await request_validation_exception_handler(request, exc)

DB = Annotated[Session, Depends(get_db)]
Slug = Annotated[str, Path(min_length=1, max_length=300, pattern=r"^[a-z0-9][a-z0-9_-]*$")]


def source(request: Request):
    primary = request.app.state.kk
    catalog = getattr(request.app.state, "catalog", None)
    # Respect an explicitly replaced source dependency instead of retaining its old client.
    return catalog if catalog is not None and catalog.primary is primary else primary


# The verified account owns the profile; anonymous movie/library requests are rejected.
viewer = resolve_viewer


Viewer = Annotated[str, Depends(viewer)]


@app.middleware("http")
async def same_origin_writes(request, call_next):
    if request.url.path.startswith("/api/auth/") and int(request.headers.get("content-length") or 0) > 8192:
        return JSONResponse({"detail": "Nội dung gửi lên quá lớn."}, status_code=413)
    if request.method in ("POST", "PUT", "DELETE", "PATCH"):
        from urllib.parse import urlparse
        origin = request.headers.get("origin")
        if origin and urlparse(origin).netloc != request.headers.get("host"):
            return JSONResponse({"detail": "Yêu cầu khác nguồn bị từ chối."}, status_code=403)
    response = await call_next(request)
    if request.url.path.startswith('/api/'):
        response.headers['Cache-Control'] = 'no-store'
    return response


@app.get("/api/health")
def health(db: DB):
    db.execute(text("SELECT 1"))
    return {"status": "ok"}


@protected.get("/api/viewer")
def identify(profile: Viewer):
    return {"guest": False}


@protected.get("/api/catalogs")
async def catalogs(request: Request):
    import asyncio
    categories, countries = await asyncio.gather(source(request).catalog("the-loai"), source(request).catalog("quoc-gia"))
    return {"categories": categories, "countries": countries}


@protected.get("/api/catalog-status")
async def catalog_status(request: Request):
    return await request.app.state.catalog.status()


@protected.get("/api/featured", response_model=MovieList)
async def featured(request: Request):
    # Keep verified high-resolution artwork on the billboard; catalog rows include both providers.
    return await request.app.state.kk.listing()


@protected.get("/api/recommendations")
def recommendations(db: DB):
    from .recommendations import empty_home
    from .db import CatalogState
    row=db.get(CatalogState,'home')
    return with_hero_info(db,row.stats) if row else empty_home()


@protected.get("/api/discovery")
async def discovery(request: Request):
    # TMDB enrichment/rankings are intentionally disabled, even if an old key exists.
    return {"configured":False,"trending":[],"popular":[],"top_rated":[]}


@protected.get("/api/movies", response_model=MovieList)
async def movies(request: Request, page: int = Query(1, ge=1, le=100000),
                 keyword: str = Query("", max_length=200),
                 type: Literal["", "phim-le", "phim-bo", "hoat-hinh", "tv-shows"] = "",
                 category: str = Query("", max_length=100, pattern=r"^[a-z0-9-]*$"),
                 country: str = Query("", max_length=100, pattern=r"^[a-z0-9-]*$"),
                 year: int | None = Query(None, ge=1880, le=2100),
                 sort_field: Literal["", "modified.time", "_id", "year"] = "",
                 sort_type: Literal["asc", "desc"] = "desc",
                 limit: int = Query(24, ge=1, le=64)):
    return await source(request).listing(page, keyword.strip(), type, category, country, year, sort_field, sort_type, limit)


@protected.get("/api/movies/{slug}/info")
def info(slug: Slug, db: DB):
    result=movie_info(db,slug)
    if result is None:
        raise HTTPException(404,"Không tìm thấy phim trong kho.")
    return result


@protected.get("/api/movies/{slug}/images", response_model=MovieArtwork)
async def artwork(slug: Slug, request: Request):
    return await source(request).artwork(slug)


@protected.get("/api/movies/{slug}", response_model=MovieDetail)
async def detail(slug: Slug, request: Request, refresh: bool = False):
    return await source(request).detail(slug,**({"refresh":True} if refresh else {}))


def movie_json(movie):
    return {"slug": movie.slug, "name": movie.name, "poster_url": movie.poster_url, "year": movie.year}


def progress_json(progress):
    return {k: getattr(progress, k) for k in ("server", "episode_slug", "episode_name", "position",
                                            "duration", "completed", "updated_at", "event_version")}


@protected.get("/api/favorites")
def favorites(profile: Viewer, db: DB):
    rows = db.scalars(select(Movie).join(Favorite).where(Favorite.profile_id == profile)
                      .order_by(Favorite.created_at.desc())).all()
    return {"items": [movie_json(m) for m in rows]}


@protected.put("/api/favorites/{slug}")
async def add_favorite(slug: Slug, request: Request, profile: Viewer, db: DB):
    indexed=movie_info(db,slug)
    movie = store_movie(db, MovieDetail(**indexed) if indexed else await source(request).detail(slug))
    stmt = insert_for(db, Favorite).values(profile_id=profile, movie_id=movie.id, created_at=now())
    db.execute(stmt.on_conflict_do_nothing(index_elements=["profile_id", "movie_id"]))
    db.commit()
    return {"favorite": True}


@protected.delete("/api/favorites/{slug}")
def remove_favorite(slug: Slug, profile: Viewer, db: DB):
    db.execute(delete(Favorite).where(Favorite.profile_id == profile,
                                     Favorite.movie_id.in_(select(Movie.id).where(Movie.slug == slug))))
    db.commit()
    return {"favorite": False}


@protected.get("/api/library/{slug}")
def movie_library(slug: Slug, profile: Viewer, db: DB):
    movie = db.scalar(select(Movie).where(Movie.slug == slug))
    if not movie:
        return {"favorite": False, "progress": []}
    favorite = db.scalar(select(Favorite.id).where(Favorite.profile_id == profile, Favorite.movie_id == movie.id))
    progress = db.scalars(select(WatchProgress).where(WatchProgress.profile_id == profile,
                                                     WatchProgress.movie_id == movie.id)
                          .order_by(WatchProgress.updated_at.desc(), WatchProgress.id.desc())).all()
    return {"favorite": favorite is not None, "progress": [progress_json(p) for p in progress]}


@protected.post("/api/progress/{slug}")
async def save_progress(slug: Slug, body: ProgressInput, request: Request, profile: Viewer, db: DB):
    known=db.execute(select(Movie,WatchProgress).join(WatchProgress).where(Movie.slug==slug,
        WatchProgress.profile_id==profile,WatchProgress.server==body.server,
        WatchProgress.episode_slug==body.episode_slug)).first()
    if known:
        movie,previous=known
        episode_name=previous.episode_name
    else:
        detail = await source(request).detail(slug)
        server = next((s for s in detail.episodes if s.id == body.server), None)
        episode = next((e for e in server.server_data if e.slug == body.episode_slug), None) if server else None
        if episode is None or not (episode.link_m3u8 or episode.link_embed):
            raise HTTPException(422, "Server hoặc tập không có nguồn phát hợp lệ.")
        movie = store_movie(db, detail)
        episode_name=episode.name
        # Optional metadata must not roll back the viewer's progress.
        with suppress(Exception), db.begin_nested():
            remember_verified(db,detail)
    import time
    # Event order, not arrival order. A newer deliberate seek backwards remains valid.
    version = body.event_version if body.event_version is not None else time.time_ns() // 1000
    values = dict(event_version=version, profile_id=profile, movie_id=movie.id, server=body.server,
                  episode_slug=body.episode_slug, episode_name=episode_name,
                  position=body.position or 0, duration=body.duration or 0,
                  completed=False, updated_at=now())
    update = {"event_version": version, "episode_name": episode_name, "updated_at": values["updated_at"]}
    if body.position is not None:
        duration = body.duration or 0
        position = min(body.position, duration) if duration else body.position
        completed = duration > 0 and position >= duration * .95
        values.update(position=position, completed=completed)
        update.update(position=position, completed=completed)
        if body.duration is not None:
            update["duration"] = duration
    stmt = insert_for(db, WatchProgress).values(**values)
    result = db.execute(stmt.on_conflict_do_update(
        index_elements=["profile_id", "movie_id", "server", "episode_slug"], set_=update,
        where=WatchProgress.event_version < version).returning(WatchProgress.id))
    accepted = result.scalar_one_or_none() is not None
    db.commit()
    return {"saved": accepted, "event_version": version}


@protected.get("/api/continue")
def continue_watching(profile: Viewer, db: DB):
    # Rank unfinished rows in SQL, never fetch the whole history or duplicate a movie.
    ranked = select(WatchProgress.id.label("id"), func.row_number().over(
        partition_by=WatchProgress.movie_id,
        order_by=(WatchProgress.updated_at.desc(), WatchProgress.id.desc())).label("rank")).where(
            WatchProgress.profile_id == profile, WatchProgress.completed.is_(False)).subquery()
    rows = db.execute(select(Movie, WatchProgress).join(WatchProgress, WatchProgress.movie_id == Movie.id)
                      .join(ranked, ranked.c.id == WatchProgress.id).where(ranked.c.rank == 1)
                      .order_by(WatchProgress.updated_at.desc()).limit(30)).all()
    return {"items": [{**movie_json(m), "progress": progress_json(p)} for m, p in rows]}


if settings.personal_only:
    from .personal import router as personal_router
    from .rooms import router as rooms_router
    app.include_router(personal_router)
    app.include_router(rooms_router)
else:
    app.include_router(protected)
