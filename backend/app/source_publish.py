"""Publish provider metadata after offline dedup; TMDB is never fetched or required."""
from itertools import islice
import uuid
from sqlalchemy import select,func,and_,or_,tuple_,update
from .db import SourceItem,CatalogEntry,CatalogState,insert_for,now
from .catalog import CatalogStore
from .catalog_sync import entry
from .schemas import MovieCard
from .ingest import BATCH,checkpoint
from .dedup import dedup_counts


def readiness(factory):
    with factory() as db:
        pending=db.scalar(select(func.count()).select_from(SourceItem).where(SourceItem.provider=='nc',SourceItem.status=='pending'))
        total=db.scalar(select(func.count()).select_from(SourceItem))
        visible=db.scalar(select(func.count()).select_from(SourceItem).where(SourceItem.present.is_(True),
            or_(SourceItem.provider=='kk',SourceItem.status.in_(['included','ambiguous']))))
        active=db.get(CatalogState,'active')
    return {'stagedItems':total,'dedupPending':pending,'sourceMovies':visible,
            'currentMovies':active.stats.get('total') if active else 0,'canPublish':bool(total and pending==0)}


def rows(factory,generation,all_rows=False):
    s=SourceItem.__table__
    old=CatalogEntry.__table__.alias('old')
    visible=and_(s.c.present.is_(True),or_(s.c.provider=='kk',s.c.status.in_(['included','ambiguous'])))
    query=select(s.c.provider,s.c.slug,s.c.payload,s.c.status,s.c.present,
        old.c.payload.label('previous'),old.c.public_slug.label('public_slug')).select_from(
        s.outerjoin(old,and_(old.c.generation==generation,old.c.provider==s.c.provider,old.c.source_slug==s.c.slug)))
    if not all_rows:
        query=query.where(or_(s.c.dirty.is_(True),old.c.public_slug.is_(None),
            func.coalesce(old.c.included,False).is_distinct_from(func.coalesce(visible,False))))
    cursor=None
    while True:
        page=query
        if cursor:page=page.where(or_(s.c.provider>cursor[0],and_(s.c.provider==cursor[0],s.c.slug>cursor[1])))
        with factory() as db:
            batch=db.execute(page.order_by(s.c.provider,s.c.slug).limit(BATCH)).mappings().all()
        if not batch:return
        for row in batch:
            payload=dict(row['payload'])
            previous=row['previous'] or {}
            # Reuse only previous PROVIDER enrichment, never cached TMDB metadata.
            if not previous.get('_tmdb_canonical'):
                for field in ('category','country','type'):
                    if not payload.get(field) and previous.get(field):payload[field]=previous[field]
            card=MovieCard(**{**payload,'slug':row['slug']})
            included=bool(row['present'] and (row['provider']=='kk' or row['status'] in ('included','ambiguous')))
            reason='included' if included else 'unlisted' if not row['present'] else 'duplicate'
            item=entry(card,row['provider'],generation,included,reason)
            if row['public_slug']:
                item['public_slug']=row['public_slug'];item['payload']['slug']=row['public_slug']
            item['payload'].update(_tmdb_canonical=False,
                _index_partial=row['provider']=='nc' and not bool(card.category and card.country and card.type),
                _index_unclassified=row['provider']=='nc' and not bool(card.category and card.country and card.type))
            yield item
        cursor=(batch[-1]['provider'],batch[-1]['slug'])


def stats(factory,generation):
    with factory() as db:
        counts=dict(db.execute(select(CatalogEntry.provider,func.count()).where(
            CatalogEntry.generation==generation,CatalogEntry.included.is_(True)).group_by(CatalogEntry.provider)).all())
        categories,countries={},{}
        unclassified=0
        for payload in db.scalars(select(CatalogEntry.payload).where(CatalogEntry.generation==generation,
                CatalogEntry.included.is_(True)).execution_options(yield_per=BATCH)):
            unclassified+=bool(payload.get('_index_partial') or payload.get('_index_unclassified'))
            for field,target in [('category',categories),('country',countries)]:
                for tag in payload.get(field,[]):
                    if len(target)<1000 or tag['slug'] in target:target[tag['slug']]=tag
    jobs={p:checkpoint(factory,p) for p in ('kk','nc')}
    return {**dedup_counts(factory),'catalogMode':'sources','total':sum(counts.values()),'added':counts.get('nc',0),
        'categories':list(categories.values()),'countries':list(countries.values()),'metadataOnly':True,
        'detailPolicy':'on-demand','unclassified':unclassified,
        'complete':all(j.get('backfill_done') and j.get('phase')=='idle' and not j.get('order_error') and
                       not j.get('pagination_drift') for j in jobs.values()),
        'pendingPages':sum(j.get('phase') in ('backfill','patch','delta') for j in jobs.values())}


def publish(factory):
    ready=readiness(factory)
    store=CatalogStore(factory);active=store.state()
    if not ready['canPublish']:return {**(active['stats'] if active else {}),**ready,'waitingForDedup':True}
    initial=not active or active['stats'].get('catalogMode')!='sources'
    generation=str(uuid.uuid4()) if initial else active['generation']
    if initial:
        previous_generation=active['generation'] if active else generation
        initial_stats={**dedup_counts(factory),'catalogMode':'sources','total':0,'added':0,'complete':False,
                       'metadataOnly':True,'categories':[],'countries':[]}
        categories,countries={},{}
        def stream():
            for item in rows(factory,previous_generation,True):
                item['generation']=generation
                initial_stats['total']+=int(item['included'])
                initial_stats['added']+=int(item['included'] and item['provider']=='nc')
                if item['included']:
                    for field,target in [('category',categories),('country',countries)]:
                        for tag in item['payload'].get(field,[]):
                            if len(target)<1000 or tag['slug'] in target:target[tag['slug']]=tag
                yield item
            initial_stats['categories']=list(categories.values())
            initial_stats['countries']=list(countries.values())
        store.publish(stream(),initial_stats,generation)
        with factory() as db,db.begin():db.execute(update(SourceItem).values(dirty=False))
    else:
        stream=iter(rows(factory,generation))
        while batch:=list(islice(stream,BATCH)):
            with factory() as db,db.begin():
                active=db.scalar(select(CatalogState).where(CatalogState.key=='active').with_for_update())
                if active.generation!=generation:raise RuntimeError('Active catalog changed')
                stmt=insert_for(db,CatalogEntry).values(batch)
                db.execute(stmt.on_conflict_do_update(index_elements=['generation','provider','source_slug'],
                    set_={k:stmt.excluded[k] for k in batch[0] if k not in ('generation','provider','source_slug','public_slug')}))
                db.execute(update(SourceItem).where(SourceItem.dirty.is_(True),tuple_(SourceItem.provider,SourceItem.slug).in_(
                    [(v['provider'],v['source_slug']) for v in batch])).values(dirty=False))
    result=stats(factory,generation)
    with factory() as db,db.begin():
        active=db.get(CatalogState,'active');active.stats,active.updated_at=result,now()
    return result
