"""Staged pipeline and additive operator status. Never scans all sources on refresh."""
import asyncio
import logging
from sqlalchemy import select, func
from .config import settings
from .db import CatalogState, SourceItem, now
from .ingest import ingest_provider, seed_legacy, checkpoint
from .dedup import deduplicate, dedup_counts
from .source_policy import SourceGuard, SourceCooldown, utc
from .catalog_publish import publish, readiness
from .tmdb_catalog import resolve_tmdb

log=logging.getLogger('uvicorn.error')


def pipeline_status(service):
    factory=service.store.factory
    active=service.store.state()
    with factory() as db:
        staged=db.get(CatalogState,'staged_seed')
        jobs={p:checkpoint(factory,p) for p in ('kk','nc')}
        policies={p:SourceGuard(factory,p).state() for p in ('kk','nc','tmdb')}
        has_jobs=bool(staged or any(jobs.values()))
        legacy=db.get(CatalogState,'index') or db.get(CatalogState,'sync')
        old_job=legacy.stats if legacy else {}
        tmdb_counts=dict(db.execute(select(SourceItem.tmdb_status,func.count()).where(SourceItem.present.is_(True)).group_by(SourceItem.tmdb_status)).all())
    stats=active['stats'] if active else {}
    cooldown={}
    for provider,policy in policies.items():
        until=utc(policy.get('cooldown_until'))
        cooldown[provider]={**policy,'active':bool(until and until>now())}
    counts=dedup_counts(factory)
    return {**service.sync_status,'ready':bool(active),'complete':bool(stats.get('complete',False)),
        'totalMovies':stats.get('total'),'addedMovies':stats.get('added',0),
        'metadataOnly':stats.get('metadataOnly',False),'unclassified':stats.get('unclassified',0),
        'pendingPages':sum(j.get('phase') in ('backfill','patch','delta') for j in jobs.values()) if has_jobs else len(old_job.get('pending_pages',[])),
        'updatedAt':active['updated_at'].isoformat() if active else None,
        'catalogMode':stats.get('catalogMode','legacy'),'providers':jobs,'cooldown':cooldown,
        **counts,'sourceDuplicates':counts['duplicates'],'duplicates':stats.get('duplicates',counts['duplicates']),'tmdb':tmdb_counts,'tmdbConfigured':bool(settings.tmdb_key),
        'publication':readiness(factory) if has_jobs else {}}


async def cycle(service):
    factory=service.store.factory
    await asyncio.to_thread(seed_legacy,factory)
    outcomes={}
    for provider,client in [('kk',service.primary),('nc',service.secondary)]:
        service.sync_status.update(phase='ingesting-'+provider)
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
    service.sync_status.update(phase='dedup')
    await asyncio.to_thread(deduplicate,factory)
    service.sync_status.update(phase='resolving-tmdb')
    try:
        tmdb=await resolve_tmdb(factory,retry=True)
    except SourceCooldown:
        tmdb={'cooldown':True}
    except asyncio.CancelledError:
        raise
    except Exception as error:
        tmdb={'deferred':True,'errorType':type(error).__name__}
        log.warning('TMDB resolution deferred; existing read model retained')
    service.sync_status.update(phase='publishing')
    result=await asyncio.to_thread(publish,factory)
    # Homepage refresh uses the published database, not 20 extra provider requests.
    if service.store.state():
        from .recommendations import refresh_home
        class DatabaseSource:
            async def listing(self,**kwargs):
                return await asyncio.to_thread(service.store.listing,**kwargs)
        await refresh_home(DatabaseSource(),service.store)
    service.sync_status.update(phase='idle')
    return {**result,'ingest':outcomes,'tmdbResolution':tmdb}
