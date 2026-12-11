"""TMDB-backed read model: one card per movie / TV season, KK then NC.

Publication is offline. The initial canonical generation is atomic; later changes
upsert bounded batches into the same generation. Unmatched entries remain aliases.
"""
from copy import deepcopy
from itertools import islice
import uuid
from sqlalchemy import select, func, case, and_, or_, tuple_, update, exists
from .db import SourceItem, TmdbItem, CatalogEntry, CatalogState, insert_for, now
from .catalog import CatalogStore
from .catalog_sync import entry
from .schemas import MovieCard
from .ingest import BATCH, checkpoint
from .dedup import dedup_counts


def readiness(factory):
    with factory() as db:
        pending = db.scalar(select(func.count()).select_from(SourceItem).where(SourceItem.present.is_(True),SourceItem.tmdb_status=='pending'))
        total = db.scalar(select(func.count()).select_from(SourceItem))
        linked=exists(select(TmdbItem.tmdb_id).where(TmdbItem.media_type==SourceItem.tmdb_ref_type,
            TmdbItem.tmdb_id==SourceItem.tmdb_ref_id,TmdbItem.season==SourceItem.tmdb_ref_season))
        matched = db.scalar(select(func.count()).select_from(SourceItem).where(SourceItem.present.is_(True),SourceItem.tmdb_status=='matched',linked))
        missing=db.scalar(select(func.count()).select_from(SourceItem).where(SourceItem.present.is_(True),SourceItem.tmdb_status=='matched',~linked))
        pending+=missing
        groups=select(SourceItem.tmdb_ref_type,SourceItem.tmdb_ref_id,SourceItem.tmdb_ref_season).where(
            SourceItem.present.is_(True),SourceItem.tmdb_status=='matched',linked).group_by(
            SourceItem.tmdb_ref_type,SourceItem.tmdb_ref_id,SourceItem.tmdb_ref_season).subquery()
        canonical_movies=db.scalar(select(func.count()).select_from(groups))
        active=db.get(CatalogState,'active')
        current_movies=active.stats.get('total') if active else 0
        seed = db.get(CatalogState,'staged_seed')
        inherited = bool(seed and seed.stats.get('legacy_complete'))
    covered = inherited or all(checkpoint(factory,p).get('backfill_done') for p in ('kk','nc'))
    return {'tmdbPending':pending,'tmdbMissingMetadata':missing,'stagedItems':total,'tmdbMatchedSources':matched,
            'currentMovies':current_movies,'canonicalMovies':canonical_movies,'coverageReady':bool(covered),
            'canPublish':bool(total and matched and covered and pending==0)}


def row_stream(factory, generation, *, all_rows=False):
    source = SourceItem.__table__
    cache = TmdbItem.__table__
    old = CatalogEntry.__table__.alias('old')
    canonical_join = and_(source.c.tmdb_ref_type==cache.c.media_type,source.c.tmdb_ref_id==cache.c.tmdb_id,
                          source.c.tmdb_ref_season==cache.c.season)
    ranked = select(source.c.provider,source.c.slug,func.row_number().over(
        partition_by=(source.c.tmdb_ref_type,source.c.tmdb_ref_id,source.c.tmdb_ref_season),
        order_by=(case((source.c.provider=='kk',0),else_=1),source.c.modified.desc().nulls_last(),source.c.slug.asc())).label('rank'))\
        .select_from(source.join(cache,canonical_join)).where(source.c.present.is_(True),source.c.tmdb_status=='matched').subquery()
    visible = and_(ranked.c.rank==1,source.c.present.is_(True))
    joined = source.outerjoin(ranked,and_(source.c.provider==ranked.c.provider,source.c.slug==ranked.c.slug))\
        .outerjoin(cache,canonical_join).outerjoin(old,and_(old.c.generation==generation,old.c.provider==source.c.provider,old.c.source_slug==source.c.slug))
    query = select(source.c.provider,source.c.slug,source.c.payload,source.c.present,source.c.tmdb_status,
                   cache.c.payload.label('metadata'),old.c.public_slug.label('saved_public_slug'),ranked.c.rank).select_from(joined)
    if not all_rows:
        query = query.where(or_(source.c.dirty.is_(True),old.c.public_slug.is_(None),
                               func.coalesce(old.c.included,False).is_distinct_from(func.coalesce(visible,False))))
    cursor = None
    while True:
        page = query
        if cursor:
            page=page.where(or_(source.c.provider>cursor[0],and_(source.c.provider==cursor[0],source.c.slug>cursor[1])))
        with factory() as db:
            rows=db.execute(page.order_by(source.c.provider,source.c.slug).limit(BATCH)).mappings().all()
        if not rows:
            return
        for row in rows:
            card=MovieCard(**row['payload'])
            # Video-specific fields stay with the selected provider; descriptive fields
            # come exclusively from TMDB once a reference has been validated.
            payload=card.model_dump()
            if row['metadata']:
                payload.update({k:v for k,v in row['metadata'].items() if k in MovieCard.model_fields})
            card=MovieCard(**{**payload,'slug':row['slug']})
            included=bool(row['present'] and row['rank']==1)
            reason='included' if included else 'unlisted' if not row['present'] else 'duplicate' if row['tmdb_status']=='matched' else 'unresolved'
            value=entry(card,row['provider'],generation,included,reason)
            if row['saved_public_slug']:
                value['public_slug']=row['saved_public_slug']
                value['payload']['slug']=row['saved_public_slug']
            value['payload'].update(_tmdb_canonical=row['tmdb_status']=='matched',_index_partial=False)
            yield value
        cursor=(rows[-1]['provider'],rows[-1]['slug'])


def stats_for_rows(factory,generation):
    with factory() as db:
        counts=dict(db.execute(select(CatalogEntry.provider,func.count()).where(CatalogEntry.generation==generation,
            CatalogEntry.included.is_(True)).group_by(CatalogEntry.provider)).all())
        categories,countries={},{}
        for payload in db.scalars(select(CatalogEntry.payload).where(CatalogEntry.generation==generation,
                CatalogEntry.included.is_(True))).yield_per(BATCH):
            for field,target in [('category',categories),('country',countries)]:
                for tag in payload.get(field,[]):
                    if len(target)<1000 or tag['slug'] in target:
                        target[tag['slug']]=tag
        duplicates=db.scalar(select(func.count()).select_from(CatalogEntry).where(CatalogEntry.generation==generation,
            CatalogEntry.payload['_import_status'].as_string()=='duplicate'))
        statuses=dict(db.execute(select(SourceItem.tmdb_status,func.count()).where(SourceItem.present.is_(True)).group_by(SourceItem.tmdb_status)).all())
    return {**dedup_counts(factory),'duplicates':duplicates,'total':sum(counts.values()),'added':counts.get('nc',0),
            'catalogMode':'tmdb','tmdbPending':statuses.get('pending',0),'tmdbUnmatched':statuses.get('unmatched',0),
            'tmdbAmbiguous':statuses.get('ambiguous',0),'metadataOnly':True,'detailPolicy':'on-demand',
            'complete':all(checkpoint(factory,p).get('backfill_done') and checkpoint(factory,p).get('phase')=='idle'
                           and not checkpoint(factory,p).get('order_error') and not checkpoint(factory,p).get('pagination_drift') for p in ('kk','nc')),
            'pendingPages':sum(checkpoint(factory,p).get('phase') in ('backfill','patch','delta') for p in ('kk','nc')),
            'categories':list(categories.values()),'countries':list(countries.values()),'unclassified':0}


def publish(factory, *, activate=False):
    ready=readiness(factory)
    store=CatalogStore(factory)
    active=store.state()
    if not ready['canPublish']:
        # Do not collapse a working 45k legacy catalog to the first 500 resolved cards.
        return {**(active['stats'] if active else {}),**ready,'waitingForTmdb':True}
    initial=not active or active['stats'].get('catalogMode')!='tmdb'
    if initial and active and not activate:
        return {**active['stats'],**ready,'waitingForActivation':True}
    generation=str(uuid.uuid4()) if initial else active['generation']
    if initial:
        # CatalogStore.publish consumes the iterator in fixed-size batches, not a list.
        previous_generation=active['generation'] if active else generation
        initial_stats={**dedup_counts(factory),'total':0,'added':0,'duplicates':0,'catalogMode':'tmdb',
                       'complete':False,'metadataOnly':True,'categories':[],'countries':[]}
        categories,countries={},{}
        def entries():
            for item in row_stream(factory,previous_generation,all_rows=True):
                item['generation']=generation
                if item['included']:
                    initial_stats['total']+=1
                    initial_stats['added']+=int(item['provider']=='nc')
                    for field,target in [('category',categories),('country',countries)]:
                        for tag in item['payload'].get(field,[]):
                            if len(target)<1000 or tag['slug'] in target:target[tag['slug']]=tag
                elif item['payload'].get('_import_status')=='duplicate':
                    initial_stats['duplicates']+=1
                yield item
            initial_stats['categories']=list(categories.values())
            initial_stats['countries']=list(countries.values())
        store.publish(entries(),initial_stats,generation)
        with factory() as db, db.begin():
            db.execute(update(SourceItem).values(dirty=False))
    else:
        stream=iter(row_stream(factory,generation))
        while batch:=list(islice(stream,BATCH)):
            with factory() as db, db.begin():
                state=db.scalar(select(CatalogState).where(CatalogState.key=='active').with_for_update())
                if state.generation!=generation:
                    raise RuntimeError('Active catalog changed during publication')
                for item in batch:
                    stmt=insert_for(db,CatalogEntry).values(**item)
                    db.execute(stmt.on_conflict_do_update(index_elements=['generation','provider','source_slug'],
                        set_={k:v for k,v in item.items() if k not in ('generation','provider','source_slug','public_slug')}))
                db.execute(update(SourceItem).where(tuple_(SourceItem.provider,SourceItem.slug).in_(
                    [(v['provider'],v['source_slug']) for v in batch])).values(dirty=False))
    stats=stats_for_rows(factory,generation)
    with factory() as db,db.begin():
        state=db.get(CatalogState,'active')
        state.stats,state.updated_at=stats,now()
    return stats


def canonical_detail(factory, public_slug):
    with factory() as db:
        active=db.get(CatalogState,'active')
        if not active:return None
        location=db.scalar(select(CatalogEntry).where(CatalogEntry.generation==active.generation,CatalogEntry.public_slug==public_slug))
        if not location or not location.payload.get('_tmdb_canonical'):return None
        card=location.payload
        cached=db.get(TmdbItem,(card['tmdb_type'],card['tmdb_id'],card.get('tmdb_season') if card['tmdb_type']=='tv' else -1))
        return deepcopy(cached.payload) if cached else None
