"""Staged pipeline and additive operator status. Never scans all sources on refresh."""
import asyncio
import logging
from sqlalchemy import select, func
from .config import settings
from .db import CatalogState, SourceItem, now
from .ingest import ingest_provider, seed_legacy, checkpoint
from .dedup import deduplicate, dedup_counts
from .source_policy import SourceGuard, SourceCooldown, utc
from .source_publish import publish, readiness

log=logging.getLogger('uvicorn.error')


def pipeline_status(service):
    factory=service.store.factory
    active=service.store.state()
    with factory() as db:
        staged=db.get(CatalogState,'staged_seed')
        seed=db.get(CatalogState,'seed:progress')
        seed_stats=seed.stats if seed else {}
        jobs={p:checkpoint(factory,p) for p in ('kk','nc')}
        policies={p:SourceGuard(factory,p).state() for p in ('kk','nc')}
        has_jobs=bool(staged or any(jobs.values()))
        legacy=db.get(CatalogState,'index') or db.get(CatalogState,'sync')
        old_job=legacy.stats if legacy else {}
        runner=db.get(CatalogState,'runner')
        live=dict(service.sync_status)
        if not live.get('syncing') and runner and (now()-utc(runner.updated_at)).total_seconds()<90:
            live.update(runner.stats)
        # TMDB cache/state remain untouched for safe migration compatibility.
    stats=active['stats'] if active else {}
    cooldown={}
    for provider,policy in policies.items():
        until=utc(policy.get('cooldown_until'))
        cooldown[provider]={**policy,'active':bool(until and until>now())}
    counts=dedup_counts(factory)
    return {**live,'ready':bool(active),'complete':bool(stats.get('complete',False)),
        'totalMovies':stats.get('total'),'addedMovies':stats.get('added',0),
        'metadataOnly':stats.get('metadataOnly',False),'unclassified':stats.get('unclassified',0),
        'pendingPages':sum(j.get('phase') in ('backfill','patch','delta') for j in jobs.values()) if has_jobs else len(old_job.get('pending_pages',[])),
        'updatedAt':active['updated_at'].isoformat() if active else None,
        'catalogMode':stats.get('catalogMode','legacy'),'providers':jobs,'cooldown':cooldown,'seed':seed_stats,
        **counts,'sourceDuplicates':counts['duplicates'],'duplicates':stats.get('duplicates',counts['duplicates']),'tmdb':{'enabled':False},'tmdbConfigured':False,
        'publication':readiness(factory) if has_jobs else {}}


async def cycle(service):
    factory=service.store.factory
    service.sync_status.update(phase='seeding-staging',completed=0,total=0)
    log.info('Catalog phase=seeding-staging')
    def seed_progress(values):
        service.sync_status.update(phase='seeding-staging',completed=values['completed'],total=values['total'])
    await asyncio.to_thread(seed_legacy,factory,seed_progress)
    outcomes={}
    service.sync_status.update(phase='ingesting-sources',completed=0,total=0)
    async def ingest_one(provider,client):
        try:
            outcomes[provider]=await ingest_provider(client,factory,provider,due_only=True)
        except SourceCooldown:
            outcomes[provider]={'cooldown':True,'requests_this_run':0}
        except asyncio.CancelledError:
            raise
        except Exception as error:
            # No URL/SQL/credentials or raw exception are logged.
            outcomes[provider]={'deferred':True,'errorType':type(error).__name__}
            log.warning('Ingest deferred provider=%s error=%s; checkpoint retained',provider,type(error).__name__)
    # Each provider is sequential and independently paced; the two providers run together.
    await asyncio.gather(ingest_one('kk',service.primary),ingest_one('nc',service.secondary))
    service.sync_status.update(phase='dedup')
    log.info('Catalog phase=dedup')
    await asyncio.to_thread(deduplicate,factory,all=True)
    service.sync_status.update(phase='publishing')
    log.info('Catalog phase=publishing')
    result=await asyncio.to_thread(publish,factory)
    # Homepage refresh uses the published database, not 20 extra provider requests.
    if service.store.state():
        from .recommendations import refresh_home
        class DatabaseSource:
            async def listing(self,**kwargs):
                return await asyncio.to_thread(service.store.listing,**kwargs)
        await refresh_home(DatabaseSource(),service.store)
    service.sync_status.update(phase='idle')
    log.info('Catalog cycle complete mode=%s total=%s',result.get('catalogMode'),result.get('total'))
    return {**result,'ingest':outcomes}
