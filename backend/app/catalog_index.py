"""Lightweight union index: list pages first, fresh episodes only when a movie is opened.

Legacy sync checkpoints/caches are deliberately left intact. The new checkpoint uses
key=index and can resume independently. A complete primary baseline is the dedup authority.
"""
import asyncio
import logging
import uuid
from copy import deepcopy
from sqlalchemy import select, delete
from .db import CatalogState, CatalogCache, now
from .catalog_sync import (entry, public_id, primary_snapshot, cached_page,
                           IncompleteImport, tag_maps)
from .identity import MovieMatcher
from .schemas import MovieCard

log = logging.getLogger("uvicorn.error")


class IndexStore:
    def __init__(self, store):
        self.store=store

    def __getattr__(self, name):
        return getattr(self.store,name)

    def checkpoint(self):
        return index_checkpoint(self.store)

    def save_job(self, generation, job):
        with self.factory() as db, db.begin():
            self._save_job(db,generation,job,key="index")

    def cache_put(self, generation, provider, key, payload):
        # Cached pages are cards, never episode inventories, HTML or video URLs.
        from .schemas import MovieList
        if key.startswith("page:"):
            payload=MovieList(**payload).model_dump(exclude_defaults=True)
        self.store.cache_put(generation,provider,key,payload)

    def apply_batch(self, generation, entries, job):
        return self.store.apply_batch(generation,entries,job,checkpoint_key="index")

    def finish_job(self, generation, job):
        # Only a COMPLETE successful scan may hide disappeared list entries.
        # Keep the rows themselves so saved public URLs remain resolvable.
        from .db import CatalogEntry
        with self.factory() as db, db.begin():
            active=db.scalar(select(CatalogState).where(CatalogState.key=="active").with_for_update())
            if not active or active.generation!=generation:raise RuntimeError("Index generation is not active")
            stale=db.scalars(select(CatalogEntry).where(CatalogEntry.generation==generation,
                CatalogEntry.provider=="nc",CatalogEntry.included.is_(True))).all()
            hidden=[row for row in stale if row.payload.get("_seen_run")!=generation]
            for row in hidden:
                row.included=False;row.payload={**row.payload,"_import_status":"unlisted"}
            if hidden:
                active.stats={**active.stats,"total":active.stats["total"]-len(hidden),
                    "added":active.stats["added"]-len(hidden),
                    "unclassified":max(0,active.stats.get("unclassified",0)-sum(bool(
                        r.payload.get("_index_partial") or r.payload.get("_index_unclassified")) for r in hidden))}
        result=self.store.finish_job(generation,job,checkpoint_key="index",cleanup_cache=False)
        # Completed light-index pages can be discarded: all rows are durable already.
        # Never delete cache/checkpoints belonging to the older importer or pending jobs.
        with self.factory() as db, db.begin():
            db.execute(delete(CatalogCache).where(CatalogCache.generation==generation,
                                                  CatalogCache.cache_key.startswith("page:")))
        return result


def index_checkpoint(store):
    with store.factory() as db:
        row=db.get(CatalogState,"index")
        return {"generation":row.generation,**row.stats} if row else None


def index_entry(movie, provider, generation, included=True, partial=False):
    values=entry(movie,provider,generation,included)
    public=movie.model_copy(update={"slug":values["public_slug"]})
    values["payload"]={**public.model_dump(exclude_defaults=True),"_seen_run":generation,
                       "_import_status":"included" if included else "duplicate",
                       "_index_partial":partial,
                       "_index_unclassified":provider=="nc" and not bool(movie.type and movie.category and movie.country)}
    return values


def retained_metadata(movie, old):
    """Reuse genre/format metadata already fetched without fetching episodes again."""
    if not old:
        return movie,True
    payload=old["payload"]
    full=not payload.get("_index_partial",False) and bool(payload.get("category") or payload.get("country"))
    if not full:
        return movie,True
    return MovieCard(**{**movie.model_dump(),**{field:payload[field] for field in ("category","country","type")
                                             if payload.get(field)}}),False


async def build_index(primary, secondary, original_store, status):
    # DEPRECATED: the default sync path is now catalog_pipeline.cycle.
    store=IndexStore(original_store)
    saved=await asyncio.to_thread(store.checkpoint)
    if saved and not saved.get("done"):
        generation=saved["generation"];job={k:v for k,v in saved.items() if k!="generation"}
    else:
        generation=str(uuid.uuid4())
        job={"mode":"light-v1","phase":"primary","done":False,"nc_next":1,
             "pending_pages":[],"primary_pending":[],"detailPolicy":"on-demand"}
        await asyncio.to_thread(store.save_job,generation,job)
    categories,countries=await asyncio.gather(primary.catalog("the-loai"),primary.catalog("quoc-gia"))
    secondary.canonical=tag_maps(categories,countries)
    active=await asyncio.to_thread(store.state)
    if job["phase"]=="primary" and active and active["generation"]==generation:
        job["phase"]="secondary"
        await asyncio.to_thread(store.save_job,generation,job)
    if job["phase"]=="primary":
        movies,primary_stats=await primary_snapshot(primary,store,generation,job,status)
        matcher=MovieMatcher()
        rows=[]
        for movie in movies.values():
            matcher.add(movie);rows.append(index_entry(movie,"kk",generation))
        # Keep saved URLs/profiles/history independent of catalog replacement.
        # Old supplemental aliases remain routable even when no longer listed.
        for old in await asyncio.to_thread(store.active_rows,"nc"):
            movie=MovieCard(**old["payload"])
            included=bool(old["included"] and not matcher.find(movie))
            old=deepcopy(old);old.update(generation=generation,included=included)
            reason="included" if included else "duplicate" if matcher.find(movie) else old["payload"].get("_import_status","unlisted")
            old["payload"].update(_seen_run=None,_import_status=reason)
            rows.append(old)
            if included:matcher.add(movie)
        stats={"total":sum(r["included"] for r in rows),
               "added":sum(r["included"] for r in rows if r["provider"]=="nc"),
               "duplicates":sum(r["payload"].get("_import_status")=="duplicate" for r in rows if r["provider"]=="nc"),
               "unavailable":0,"complete":False,"metadataOnly":True,"detailPolicy":"on-demand",
               "unclassified":sum(bool(r["included"] and (r["payload"].get("_index_partial") or r["payload"].get("_index_unclassified"))) for r in rows),
               "primary":primary_stats,"categories":categories,"countries":countries}
        await asyncio.to_thread(store.publish,rows,stats,generation)
        job["phase"]="secondary"
        await asyncio.to_thread(store.save_job,generation,job)
    active_rows=await asyncio.to_thread(store.active_rows)
    matcher=MovieMatcher()
    old_by_slug={row["source_slug"]:row for row in active_rows if row["provider"]=="nc"}
    processed={row["source_slug"] for row in active_rows if row["provider"]=="nc"
               and row["payload"].get("_seen_run")==generation}
    retained_matcher=MovieMatcher()
    retained_by_public={}
    for row in active_rows:
        if row["included"]:
            if row["provider"]=="kk" or row["payload"].get("_seen_run")==generation:
                matcher.add(MovieCard(**row["payload"]))
            else:
                retained_matcher.add(MovieCard(**row["payload"]));retained_by_public[row["public_slug"]]=row
    first=await cached_page(secondary,store,generation,"nc",1)
    pages=first.pagination.totalPages
    if not pages:raise IncompleteImport("Missing secondary pagination")
    job["nc_pages"]=max(job.get("nc_pages",0),pages)
    status.update(phase="indexing-secondary",completed=job["nc_next"]-1,total=job["nc_pages"])

    async def page(number,advance):
        pending=set(job["pending_pages"])
        try:
            listing=await cached_page(secondary,store,generation,"nc",number)
        except Exception:
            pending.add(number)
            if advance:job["nc_next"]=number+1
            job["pending_pages"]=sorted(pending)
            await asyncio.to_thread(store.save_job,generation,job)
            return
        batch=[]
        job["nc_pages"]=max(job["nc_pages"],listing.pagination.totalPages or 0)
        for original in listing.items:
            if original.slug in processed:continue
            movie,partial=retained_metadata(original,old_by_slug.get(original.slug))
            public=public_id(movie)
            included=not matcher.find(movie,ignore_slug=public)
            row=index_entry(movie,"nc",generation,included,partial)
            if included:
                old_alias=retained_matcher.find(movie,ignore_slug=public)
                if old_alias and old_alias.slug in retained_by_public:
                    previous=deepcopy(retained_by_public.pop(old_alias.slug))
                    previous["included"]=False
                    previous["payload"].update(_import_status="duplicate")
                    batch.append(previous)
            batch.append(row);processed.add(original.slug)
            if included:matcher.add(MovieCard(**row["payload"]))
        pending.discard(number)
        if advance:job["nc_next"]=number+1
        job["pending_pages"]=sorted(pending)
        stats=await asyncio.to_thread(store.apply_batch,generation,batch,job)
        status.update(completed=job["nc_next"]-1,total=job["nc_pages"],addedMovies=stats["added"])
        if number%100==0:log.info("Index: %s/%s supplemental pages, %s visible movies",number,job["nc_pages"],stats["total"])

    while job["nc_next"]<=job["nc_pages"]:
        await page(job["nc_next"],True)
    for number in list(job["pending_pages"]):
        await page(number,False)
    if job["pending_pages"]:
        status.update(phase="retrying",error="Một số trang chưa đọc được; chỉ mục đã có vẫn được giữ.")
        raise IncompleteImport("Index pages pending; resume retained")
    result=await asyncio.to_thread(store.finish_job,generation,job)
    status.update(phase="complete",error=None)
    return result
