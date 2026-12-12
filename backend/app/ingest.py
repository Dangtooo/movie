"""Page-at-a-time durable ingestion. Never fetch episodes or match while crawling."""
import asyncio
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import logging
import uuid
from sqlalchemy import select, update, delete, func
from .config import settings
from .db import SourceItem, SourceTitle, CatalogState, CatalogEntry, insert_for, now
from .identity import normalized_identity, title_keys
from .schemas import MovieCard
from .source_policy import SourceGuard, utc

log = logging.getLogger('uvicorn.error')
BATCH = 300


def timestamp(value):
    try:
        return utc(value) if value else None
    except (ValueError, TypeError):
        return None


def checkpoint(factory, provider):
    with factory() as db:
        row = db.get(CatalogState, 'ingest:'+provider)
        return deepcopy(row.stats) if row else {}


def save_checkpoint(db, provider, job):
    stmt = insert_for(db, CatalogState).values(key='ingest:'+provider, generation=job['run_id'],
                                              stats=deepcopy(job), updated_at=now())
    db.execute(stmt.on_conflict_do_update(index_elements=['key'], set_={
        'generation': job['run_id'], 'stats': deepcopy(job), 'updated_at': now()}))


def stage_card(db, provider, movie, seen_at, *, force=False):
    # A MovieDetail subclass must never leak its episodes/content into staging.
    card = MovieCard(**movie.model_dump())
    modified = timestamp(card.modified_at)
    old = db.get(SourceItem, (provider, card.slug))
    if old and utc(old.modified) == modified and not force and (modified is not None or old.payload == card.model_dump(exclude_defaults=True)):
        old.last_seen = seen_at
        if not old.present:
            old.present, old.dirty = True, True
            return True
        return False
    values = dict(provider=provider, slug=card.slug, modified=modified,
                  payload=card.model_dump(exclude_defaults=True), **normalized_identity(card),
                  status='included' if provider=='kk' else 'pending', matched_to=None, match_method=None,
                  last_seen=seen_at, present=True, dirty=True, detail_attempted_at=None,
                  tmdb_status='pending', tmdb_checked_at=None)
    if old is None:
        db.add(SourceItem(**values, first_seen=seen_at))
    else:
        for field, value in values.items():
            setattr(old, field, value)
    db.flush()
    db.execute(delete(SourceTitle).where(SourceTitle.provider==provider, SourceTitle.slug==card.slug))
    db.execute(SourceTitle.__table__.insert(), [{'provider':provider,'slug':card.slug,'title':t} for t in title_keys(card)]) if title_keys(card) else None
    return True


def commit_page(factory, provider, listing, job, at, hide_before=None):
    with factory() as db, db.begin():
        changed = sum(stage_card(db, provider, movie, at) for movie in listing.items)
        if provider=='kk' and changed:
            db.execute(update(SourceItem).where(SourceItem.provider=='nc', SourceItem.status!='pending').values(status='pending'))
        if hide_before:
            if provider=='kk':
                db.execute(update(SourceItem).where(SourceItem.provider=='nc', SourceItem.status!='pending').values(status='pending'))
            db.execute(update(SourceItem).where(SourceItem.provider==provider,
                SourceItem.last_seen < hide_before, SourceItem.present.is_(True)).values(present=False,dirty=True))
        save_checkpoint(db, provider, job)
        return changed


def check_order(items, previous=None):
    """Runtime assertion of the descending-modified contract, including page boundaries.

    Missing/inverted timestamps disable early stopping; they never trigger a hidden
    automatic full refresh. Backfill still stores the data and reports the problem.
    """
    dates = [timestamp(m.modified_at) for m in items]
    ordered = all(d is not None for d in dates)
    if ordered and dates:
        ordered = all(a >= b for a,b in zip(dates,dates[1:])) and (previous is None or previous >= dates[0])
    return ordered, dates[-1] if dates else previous, dates


async def ingest_provider(client, factory, provider, *, full=False, due_only=False, config=settings, clock=now):
    if provider not in ('kk','nc'):
        raise ValueError('Unknown provider')
    guard = SourceGuard(factory, provider, config, clock)
    guard.attach(client)
    job = await asyncio.to_thread(checkpoint, factory, provider)
    at = utc(clock())
    if job.get('phase') not in ('backfill','patch','delta'):
        full_at = timestamp(job.get('last_full_at'))
        rescan = full or not job.get('backfill_done') or (config.full_rescan_days > 0 and full_at and
                      at-full_at >= timedelta(days=config.full_rescan_days))
        watermark = timestamp(job.get('watermark'))
        if not rescan and due_only and watermark and (at-watermark).total_seconds() < config.catalog_refresh_seconds:
            return {**job, 'requests_this_run':0}
        job.update(run_id=str(uuid.uuid4()), phase='backfill' if rescan else 'delta', next_page=1,
                   run_started_at=at.isoformat(), crawl_started_at=at.isoformat() if rescan else job.get('crawl_started_at'),
                   cutoff=job.get('watermark') if not rescan else None, previous_modified=None,
                   ordered=True, pages_this_run=0, source_total_at_start=None, pagination_drift=False)
        with factory() as db, db.begin():
            save_checkpoint(db, provider, job)
    before = guard.state().get('requests_total',0)
    walked = 0
    try:
        while True:
            page = job['next_page']
            # These are existing adapter parameters, covered by HTTP contract fixtures.
            # No guessed sort argument is sent to NguonC.
            async def request():
                # Backfill repair/delta must observe a fresh head, not the API-serving
                # client's 30-second listing cache. Keep detail/artwork caches intact.
                if hasattr(client,'cache'):
                    path='/v1/api/danh-sach' if provider=='kk' else '/api/films/phim-moi-cap-nhat'
                    for cache_key in list(client.cache):
                        if cache_key[0]==path:client.cache.pop(cache_key,None)
                result = (await client.listing(page=page, sort_field='modified.time', sort_type='desc')
                          if provider=='kk' else await client.listing(page=page))
                pages=result.pagination.totalPages
                if result.pagination.currentPage!=page or pages is None or pages<0:
                    raise ValueError('Source pagination contract changed; checkpoint retained')
                if not result.items and pages!=0:
                    raise ValueError('Unexpected empty source page; checkpoint retained')
                if pages==0:
                    with factory() as db:
                        if db.scalar(select(SourceItem.slug).where(SourceItem.provider==provider).limit(1)):
                            raise ValueError('Empty feed cannot erase an existing source; checkpoint retained')
                return result
            listing = await guard.call(client, request)
            pages = listing.pagination.totalPages
            ordered, last, dates = check_order(listing.items, timestamp(job.get('previous_modified')))
            job['ordered'] = bool(job['ordered'] and ordered)
            job['previous_modified'] = last.isoformat() if last else None
            total_items=listing.pagination.totalItems
            if job.get('source_total_at_start') is None:
                job['source_total_at_start']=total_items
            elif total_items is not None and total_items!=job['source_total_at_start']:
                job['pagination_drift']=True
            job['total_pages'] = pages
            job['next_page'] = page+1
            job['pages_this_run'] += 1
            cutoff = timestamp(job.get('cutoff'))
            boundary = bool(cutoff and job.get('ordering_verified') and job['ordered'] and
                            any(d and d < cutoff for d in dates))
            end = page >= pages
            walked += 1
            # Page, phase transitions and disappearance marking are one transaction.
            # There is no crash window with cursor=last_page+1 and the old phase.
            if job['phase']=='backfill' and end:
                job.update(phase='patch', next_page=1, previous_modified=None,
                    ordering_verified=job['ordered'], ordered=True,
                    patch_started_at=utc(clock()).isoformat(), cutoff=job['crawl_started_at'])
                await asyncio.to_thread(commit_page,factory,provider,listing,job,utc(clock()))
                continue
            if job['phase'] in ('patch','delta') and (boundary or end):
                hide_before = None
                if job['phase']=='patch':
                    if job['ordered'] and job.get('ordering_verified') and pages and not job.get('pagination_drift'):
                        hide_before = timestamp(job['crawl_started_at'])
                    job.update(backfill_done=True,last_full_at=utc(clock()).isoformat())
                job['watermark'] = job.get('patch_started_at') if job['phase']=='patch' else job['run_started_at']
                job.update(phase='idle',ordering_verified=bool(job['ordered'] and job.get('ordering_verified')),
                    last_completed_at=utc(clock()).isoformat(),order_error=not job['ordered'])
                await asyncio.to_thread(commit_page,factory,provider,listing,job,utc(clock()),hide_before)
                return job
            limit = config.delta_max_pages if job.get('ordering_verified') and job['ordered'] else 3
            capped = job['phase']=='delta' and walked >= max(1,limit)
            if capped:
                job['order_error'] = not job['ordered'] or not job.get('ordering_verified')
                if job['order_error']:
                    job.update(phase='idle',next_page=1)
            await asyncio.to_thread(commit_page,factory,provider,listing,job,utc(clock()))
            if capped:
                return job
    finally:
        count = guard.state().get('requests_total',0)-before
        job['requests_this_run'] = count
        log.info('Staged ingest provider=%s phase=%s requests=%s next_page=%s',provider,job.get('phase'),count,job.get('next_page'))


def seed_legacy(factory):
    """One-time streaming import of the existing active read model; never resets it.

    This is not proof of a completed crawl. Backfill checkpoints still start normally.
    """
    with factory() as db:
        if db.get(CatalogState,'staged_seed'):
            return
        active = db.get(CatalogState,'active')
        if active is None:
            return
        generation = active.generation
        legacy_complete = bool(active.stats.get('complete'))
    for provider in ('kk','nc'):
        cursor = ''
        while True:
            with factory() as db:
                rows = db.execute(select(CatalogEntry.source_slug,CatalogEntry.payload).where(
                    CatalogEntry.generation==generation, CatalogEntry.provider==provider,
                    CatalogEntry.source_slug>cursor).order_by(CatalogEntry.source_slug).limit(BATCH)).all()
            if not rows:
                break
            with factory() as db, db.begin():
                for slug,payload in rows:
                    if db.get(SourceItem,(provider,slug)) is None:
                        stage_card(db,provider,MovieCard(**{**payload,'slug':slug}),now())
                        if payload.get('_import_status')=='unlisted':
                            db.get(SourceItem,(provider,slug)).present=False
                if provider=='kk':
                    db.execute(update(SourceItem).where(SourceItem.provider=='nc', SourceItem.status!='pending').values(status='pending'))
            cursor = rows[-1][0]
    with factory() as db, db.begin():
        db.add(CatalogState(key='staged_seed',generation=generation,stats={'done':True,'legacy_complete':legacy_complete}))
