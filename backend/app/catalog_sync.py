"""Resumable imports: persist each response and expose verified films batch by batch."""
import asyncio
import hashlib
import logging
import uuid
from datetime import datetime, timezone

from fastapi import HTTPException
from sqlalchemy import text

from .identity import MovieMatcher, fold
from .schemas import MovieCard, MovieList

log = logging.getLogger('uvicorn.error')


class IncompleteImport(RuntimeError):
    pass


def modified(movie):
    try:
        value = datetime.fromisoformat(movie.modified_at.replace('Z','+00:00'))
        return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value
    except (ValueError,AttributeError):
        return datetime(1900,1,1,tzinfo=timezone.utc)


def public_id(movie):
    return 'film-'+hashlib.sha256(('nc:'+movie.slug).encode()).hexdigest()[:24]


def entry(movie,provider,generation,included=True,reason=None):
    slug = movie.slug if provider=='kk' else public_id(movie)
    payload = movie.model_copy(update={'slug':slug}).model_dump()
    payload.update(_seen_run=generation,_import_status=reason or ('included' if included else 'duplicate'))
    return dict(generation=generation,provider=provider,source_slug=movie.slug,public_slug=slug,
                included=included,payload=payload,search_text=fold(movie.name+' '+movie.origin_name),
                movie_type=movie.type,year=movie.year,
                categories='|'+'|'.join(tag.slug for tag in movie.category)+'|',
                countries='|'+'|'.join(tag.slug for tag in movie.country)+'|',modified_at=modified(movie))


async def pool(items,callback,workers=2):
    queue=asyncio.Queue()
    for item in items:queue.put_nowait(item)
    async def worker():
        while not queue.empty():
            await callback(queue.get_nowait())
            await asyncio.sleep(.05)
    tasks=[asyncio.create_task(worker()) for _ in range(workers)]
    try:await asyncio.gather(*tasks)
    finally:
        for task in tasks:
            if not task.done():task.cancel()
        await asyncio.gather(*tasks,return_exceptions=True)


async def retry_request(callback):
    for attempt in range(4):
        try:return await callback()
        except HTTPException as exc:
            if exc.status_code!=503 or attempt==3:raise
            value=(exc.headers or {}).get('Retry-After')
            try:delay=float(value) if value else 2**(attempt+1)
            except ValueError:raise exc
            if delay>300:raise
            await asyncio.sleep(max(1,delay))


async def cached_page(client,store,generation,provider,number):
    cached=await asyncio.to_thread(store.cache_get,generation,provider,'page:'+str(number))
    if cached is not None:return MovieList(**cached)
    result=await retry_request(lambda:client.listing(page=number,sort_field='_id',sort_type='asc') if provider=='kk' else client.listing(page=number))
    if result.pagination.currentPage!=number:
        raise IncompleteImport('Source returned the wrong page')
    if not result.items and number<=(result.pagination.totalPages or 0):
        raise IncompleteImport('Unexpected empty source page')
    await asyncio.to_thread(store.cache_put,generation,provider,'page:'+str(number),result.model_dump())
    return result


async def primary_snapshot(primary,store,generation,job,status):
    first=await cached_page(primary,store,generation,'kk',1)
    pages=first.pagination.totalPages
    if not pages or not first.items:raise IncompleteImport('Missing primary pagination')
    cached=await asyncio.to_thread(store.cached_pages,generation,'kk')
    failed=[]
    completed=len([number for number in cached if number<=pages])
    status.update(phase='indexing',completed=completed,total=pages)
    async def read(number):
        nonlocal completed
        if number in cached:return
        try:
            result=await cached_page(primary,store,generation,'kk',number)
            cached[number]=result.model_dump()
            completed+=1
            status['completed']=completed
            if completed%100==0:log.info('Primary checkpoint: %s/%s pages saved',completed,pages)
        except Exception as exc:
            if isinstance(exc,asyncio.CancelledError):raise
            failed.append(number)
            log.warning('Primary page %s deferred: %s',number,exc)
    await pool((number for number in range(1,pages+1) if number not in cached),read)
    job.update(primary_pages=pages,primary_saved=completed,primary_pending=failed)
    await asyncio.to_thread(store.save_job,generation,job)
    if failed:raise IncompleteImport(f'{len(failed)} primary pages pending; successful pages retained')
    movies={movie['slug']:MovieCard(**movie) for number in range(1,pages+1) for movie in cached[number]['items']}
    return movies,{'pages':pages,'records':len(movies),'sourceTotals':[first.pagination.totalItems]}


def tag_maps(categories,countries):
    return {'category':{fold(tag['name']):tag for tag in categories},'country':{fold(tag['name']):tag for tag in countries}}


async def build(primary,secondary,store,status):
    saved=await asyncio.to_thread(store.checkpoint)
    if saved and not saved.get('done'):
        generation=saved['generation'];job={k:v for k,v in saved.items() if k!='generation'}
    else:
        generation=str(uuid.uuid4())
        job={'phase':'primary','done':False,'nc_next':1,'pending_pages':[],'primary_pending':[]}
        await asyncio.to_thread(store.save_job,generation,job)
    categories,countries=await asyncio.gather(primary.catalog('the-loai'),primary.catalog('quoc-gia'))
    secondary.canonical=tag_maps(categories,countries)
    current=await asyncio.to_thread(store.state)
    if job['phase']=='primary' and current and current['generation']==generation:
        job['phase']='secondary'
        await asyncio.to_thread(store.save_job,generation,job)
    if job['phase']=='primary':
        kk,kk_stats=await primary_snapshot(primary,store,generation,job,status)
        matcher=MovieMatcher()
        rows=[]
        for movie in kk.values():
            matcher.add(movie);rows.append(entry(movie,'kk',generation))
        # Preserve already imported films during subsequent refreshes; do not erase them
        # just because the other source has a temporary outage.
        retained=await asyncio.to_thread(store.active_rows,'nc')
        for old in retained:
            movie=MovieCard(**old['payload'])
            include=bool(old['included'] and not matcher.find(movie))
            old.update(generation=generation,included=include)
            old['payload']={**old['payload'],'_seen_run':None,
                            '_import_status':old['payload'].get('_import_status','included') if include==bool(old['payload'].get('_import_status')=='included') else ('included' if include else 'duplicate')}
            rows.append(old)
            if include:matcher.add(movie)
        added=sum(row['included'] for row in rows if row['provider']=='nc')
        stats={'total':len(kk)+added,'added':added,
               'duplicates':sum(row['payload'].get('_import_status')=='duplicate' for row in rows if row['provider']=='nc'),
               'unavailable':sum(row['payload'].get('_import_status')=='unavailable' for row in rows if row['provider']=='nc'),'complete':False,
               'primary':kk_stats,'categories':categories,'countries':countries}
        # A complete primary baseline is atomic. Unlike the old implementation, verified
        # secondary pages no longer have to wait for every other secondary page to succeed.
        await asyncio.to_thread(store.publish,rows,stats,generation)
        job['phase']='secondary'
        await asyncio.to_thread(store.save_job,generation,job)
        log.info('Baseline published: %s films; resuming additions at page %s',stats['total'],job['nc_next'])
    rows=await asyncio.to_thread(store.active_rows)
    matcher=MovieMatcher()
    processed=set()
    for row in rows:
        if row['included']:matcher.add(MovieCard(**row['payload']))
        if row['provider']=='nc' and row['payload'].get('_seen_run')==generation:processed.add(row['source_slug'])
    try:first=await cached_page(secondary,store,generation,'nc',1)
    except Exception:
        job['pending_pages']=sorted(set(job['pending_pages'])|{1})
        await asyncio.to_thread(store.save_job,generation,job)
        raise
    pages=first.pagination.totalPages or 0
    if not pages:raise IncompleteImport('Missing secondary pagination')
    job['nc_pages']=max(job.get('nc_pages',0),pages)
    status.update(phase='matching',completed=job['nc_next']-1,total=job['nc_pages'])

    async def normalize(movie):
        cached=await asyncio.to_thread(store.cache_get,generation,'nc','detail:'+movie.slug,movie.modified_at)
        if cached is not None:
            return MovieCard(**cached['movie']) if cached.get('available') else None
        try:
            detail=await retry_request(lambda:secondary.detail(movie.slug))
            available=any(ep.link_m3u8 or ep.link_embed for server in detail.episodes for ep in server.server_data)
            value=MovieCard(**detail.model_dump())
        except HTTPException as exc:
            if exc.status_code!=404:raise
            available=False;value=movie
        await asyncio.to_thread(store.cache_put,generation,'nc','detail:'+movie.slug,
                                {'input_modified':movie.modified_at,'available':available,'movie':value.model_dump()})
        return value if available else None

    async def import_page(number,advance):
        pending=set(job['pending_pages'])
        batch=[];failed=False
        try:result=await cached_page(secondary,store,generation,'nc',number)
        except Exception as exc:
            log.warning('Secondary page %s deferred: %s',number,exc)
            result=None;failed=True
        if result:
            job['nc_pages']=max(job['nc_pages'],result.pagination.totalPages or 0)
            for original in result.items:
                if original.slug in processed:continue
                slug=public_id(original)
                try:
                    if matcher.find(original,ignore_slug=slug):
                        row=entry(original,'nc',generation,False,'duplicate')
                    else:
                        movie=await normalize(original)
                        included=bool(movie and not matcher.find(movie,ignore_slug=slug))
                        reason='included' if included else 'duplicate' if movie else 'unavailable'
                        row=entry(movie or original,'nc',generation,included,reason)
                        if included:matcher.add(MovieCard(**row['payload']))
                    batch.append(row);processed.add(original.slug)
                except Exception as exc:
                    failed=True
                    log.warning('Film %s deferred on page %s: %s',original.slug,number,exc)
        if failed:pending.add(number)
        else:pending.discard(number)
        if advance:job['nc_next']=number+1
        job['pending_pages']=sorted(pending)
        stats=await asyncio.to_thread(store.apply_batch,generation,batch,job)
        status.update(completed=job['nc_next']-1,total=job['nc_pages'],addedMovies=stats['added'])
        if number%20==0 or (batch and stats['added']<30):
            log.info('Import page %s/%s: %s added films, %s total, %s pending pages',number,job['nc_pages'],stats['added'],stats['total'],len(pending))

    while job['nc_next']<=job['nc_pages']:
        await import_page(job['nc_next'],True)
    # Retry only failed pages, not thousands of pages already processed.
    for number in list(job['pending_pages']):await import_page(number,False)
    if job['pending_pages']:
        status.update(phase='retrying',error=f"{len(job['pending_pages'])} trang đang chờ thử lại; phim đã thêm vẫn dùng được.")
        raise IncompleteImport('Deferred pages remain; cursor and imported films are durable')
    result=await asyncio.to_thread(store.finish_job,generation,job)
    status.update(phase='complete',error=None)
    log.info('Import complete: %s films, %s additions',result['total'],result['added'])
    return result


async def sync_once(service):
    engine=service.store.factory.kw['bind']
    with engine.connect() as lock:
        postgres=engine.dialect.name=='postgresql'
        if postgres:
            acquired=lock.scalar(text('SELECT pg_try_advisory_lock(43918101)'));lock.commit()
            if not acquired:return None
        service.sync_status.update(syncing=True,error=None)
        service.primary.rate_interval=service.secondary.rate_interval=.16
        try:
            from .catalog_index import build_index
            from .recommendations import refresh_home
            try:await refresh_home(service.primary,service.store)
            except Exception:log.warning('Homepage snapshot deferred; previous recommendations retained')
            return await build_index(service.primary,service.secondary,service.store,service.sync_status)
        finally:
            service.primary.rate_interval=service.secondary.rate_interval=0
            service.sync_status['syncing']=False
            if postgres:
                lock.execute(text('SELECT pg_advisory_unlock(43918101)'));lock.commit()


async def background_sync(service,interval):
    while True:
        state=await asyncio.to_thread(service.store.state)
        from .catalog_index import index_checkpoint
        checkpoint=await asyncio.to_thread(index_checkpoint,service.store) or await asyncio.to_thread(service.store.checkpoint)
        unfinished=bool(checkpoint and not checkpoint.get('done'))
        updated=state['updated_at'] if state else None
        if updated and updated.tzinfo is None:updated=updated.replace(tzinfo=timezone.utc)
        age=(datetime.now(timezone.utc)-updated).total_seconds() if updated else interval
        if not unfinished and age<interval:
            await asyncio.sleep(max(1,interval-age));continue
        try:
            result=await sync_once(service)
            await asyncio.sleep(30 if result is None else interval)
        except asyncio.CancelledError:raise
        except Exception:
            service.sync_status.update(phase='retrying',error='Đang chờ thử lại các phần lỗi; tiến độ và phim đã thêm được giữ.')
            log.exception('Import paused; checkpoints and published additions retained')
            await asyncio.sleep(60)
