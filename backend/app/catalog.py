"""A single paginated catalog, backed by an atomically published metadata snapshot."""
import asyncio
import math

from fastapi import HTTPException
from sqlalchemy import select, func, insert, delete
from itertools import islice

from .db import CatalogEntry, CatalogState, now
from .catalog_checkpoint import CheckpointMixin
from .identity import fold
from .schemas import MovieCard, MovieList, MovieArtwork, Pagination

TYPE_KEYS = {"phim-le": "single", "phim-bo": "series", "hoat-hinh": "hoathinh", "tv-shows": "tvshows"}


class CatalogStore(CheckpointMixin):
    def __init__(self, factory):
        self.factory = factory

    def state(self):
        with self.factory() as db:
            state = db.get(CatalogState, "active")
            return {"generation": state.generation, "updated_at": state.updated_at, "stats": state.stats} if state else None

    def lookup(self, slug):
        with self.factory() as db:
            state = db.get(CatalogState, "active")
            if not state:
                return None
            row = db.scalar(select(CatalogEntry).where(CatalogEntry.generation == state.generation,
                                                       CatalogEntry.public_slug == slug))
            return {"provider": row.provider, "source_slug": row.source_slug} if row else None

    def listing(self, page=1, keyword="", type="", category="", country="", year=None,
                sort_field="", sort_type="desc", limit=24):
        with self.factory() as db:
            state = db.get(CatalogState, "active")
            if not state:
                return None
            conditions = [CatalogEntry.generation == state.generation, CatalogEntry.included.is_(True)]
            if type:
                conditions.append(CatalogEntry.movie_type == TYPE_KEYS[type])
            if category:
                conditions.append(CatalogEntry.categories.contains("|" + category + "|", autoescape=True))
            if country:
                conditions.append(CatalogEntry.countries.contains("|" + country + "|", autoescape=True))
            if year:
                conditions.append(CatalogEntry.year == year)
            for word in fold(keyword).split():
                conditions.append(CatalogEntry.search_text.contains(word, autoescape=True))
            total = db.scalar(select(func.count()).select_from(CatalogEntry).where(*conditions))
            column = CatalogEntry.year if sort_field == "year" else CatalogEntry.public_slug if sort_field == "_id" else CatalogEntry.modified_at
            order = column.asc() if sort_type == "asc" else column.desc()
            rows = db.scalars(select(CatalogEntry).where(*conditions).order_by(order.nulls_last(), CatalogEntry.public_slug.asc())
                              .offset((page - 1) * limit).limit(limit)).all()
            return MovieList(items=[MovieCard(**row.payload) for row in rows], pagination=Pagination(
                currentPage=page, totalPages=math.ceil(total / limit), totalItems=total, totalItemsPerPage=limit))

    def enrich(self, source_slug, detail):
        """Store card metadata only; never persist the episode inventory in the index."""
        with self.factory() as db, db.begin():
            active=db.scalar(select(CatalogState).where(CatalogState.key=="active").with_for_update())
            if not active:return
            row=db.get(CatalogEntry,(active.generation,"nc",source_slug))
            if not row or not row.payload.get("_index_partial") or row.payload.get("_tmdb_canonical"):return
            card=MovieCard(**detail.model_dump()).model_copy(update={"slug":row.public_slug})
            private={k:v for k,v in row.payload.items() if k.startswith("_")}
            classified=bool(card.type and card.category and card.country)
            row.payload={**card.model_dump(exclude_defaults=True),**private,"_index_partial":False,"_index_unclassified":not classified}
            row.movie_type=card.type;row.year=card.year
            row.search_text=fold(card.name+" "+card.origin_name)
            row.categories="|"+"|".join(t.slug for t in card.category)+"|"
            row.countries="|"+"|".join(t.slug for t in card.country)+"|"
            if row.included and classified:
                active.stats={**active.stats,"unclassified":max(0,active.stats.get("unclassified",0)-1)}

    def publish(self, entries, stats, generation):
        """No partial pages become visible. Retain the previous generation for in-flight readers."""
        with self.factory() as db, db.begin():
            previous = db.get(CatalogState, "active")
            keep = [generation] + ([previous.generation] if previous else [])
            stream = iter(entries)
            while batch := list(islice(stream, 500)):
                db.execute(insert(CatalogEntry), batch)
            if previous:
                previous.generation, previous.updated_at, previous.stats = generation, now(), stats
            else:
                db.add(CatalogState(key="active", generation=generation, updated_at=now(), stats=stats))
            db.execute(delete(CatalogEntry).where(CatalogEntry.generation.not_in(keep)))


class UnifiedCatalog:
    def __init__(self, primary, secondary, store):
        self.primary, self.secondary, self.store = primary, secondary, store
        self.sync_status = {"syncing": False, "phase": "idle", "completed": 0, "total": 0}

    async def listing(self, *args, **kwargs):
        result = await asyncio.to_thread(self.store.listing, *args, **kwargs)
        return result if result is not None else await self.primary.listing(*args, **kwargs)

    async def detail(self, slug, refresh=False):
        location = await asyncio.to_thread(self.store.lookup, slug)
        from .source_policy import SourceGuard
        async def guarded(provider,slug):
            client = self.primary if provider=='kk' else self.secondary
            guard=SourceGuard(self.store.factory,provider);guard.attach(client)
            return await guard.call(client,lambda:client.detail(slug,**({'refresh':True} if refresh else {})))
        if location:
            result = await guarded(location['provider'],location['source_slug'])
            if location["provider"]=="nc":
                try:await asyncio.to_thread(self.store.enrich,location["source_slug"],result)
                except Exception:pass  # Index enrichment must not prevent opening a movie.
        else:
            try:
                result = await guarded('kk',slug)
            except HTTPException as exc:
                if exc.status_code != 404:
                    raise
                result = await guarded('nc',slug)
        # Canonical metadata is read from PostgreSQL, never fetched from TMDB here.
        from .catalog_publish import canonical_detail
        metadata = await asyncio.to_thread(canonical_detail,self.store.factory,slug)
        return result.model_copy(update={**(metadata or {}),"slug": slug})

    async def artwork(self, slug):
        location = await asyncio.to_thread(self.store.lookup, slug)
        if location and location["provider"] != "kk":
            return MovieArtwork()
        return await self.primary.artwork(location["source_slug"] if location else slug)

    async def catalog(self, kind):
        state = await asyncio.to_thread(self.store.state)
        field = "categories" if kind == "the-loai" else "countries"
        if state and field in state["stats"]:
            return state["stats"][field]
        return await self.primary.catalog(kind)

    async def get(self, *args, **kwargs):
        # Optional TMDB discovery still uses the primary provider's supported resolver.
        return await self.primary.get(*args, **kwargs)

    async def status(self):
        from .catalog_pipeline import pipeline_status
        return await asyncio.to_thread(pipeline_status,self)

    async def legacy_status(self):
        state = await asyncio.to_thread(self.store.state)
        from .catalog_index import index_checkpoint
        job = await asyncio.to_thread(index_checkpoint,self.store) or await asyncio.to_thread(self.store.checkpoint)
        return {**(job or {}), **self.sync_status, "ready": bool(state),
                "complete": bool(state and state["stats"].get("complete", True)),
                "totalMovies": state["stats"]["total"] if state else None,
                "addedMovies": state["stats"].get("added",0) if state else 0,
                "metadataOnly": bool(state and state["stats"].get("metadataOnly")),
                "unclassified": state["stats"].get("unclassified",0) if state else 0,
                "pendingPages": len((job or {}).get("pending_pages",[])),
                "updatedAt": state["updated_at"].isoformat() if state else None}
