"""Offline, bounded SQL deduplication. Only resolve_ambiguous may use the network."""
import asyncio
import logging
from sqlalchemy import select, update, and_, or_, exists, func, case, literal, any_
from .db import SourceItem, SourceTitle, now
from .ingest import stage_card, BATCH
from .source_policy import SourceGuard
from .config import settings

log=logging.getLogger('uvicorn.error')


def compatible_sql(kk, nc):
    # Match keys use valid tt-digits only, but compatible() also rejects conflicting
    # non-empty raw identifiers. Keep that distinction for malformed upstream IDs.
    kk_imdb=func.coalesce(kk.c.payload['imdb_id'].as_string(),'')
    nc_imdb=func.coalesce(nc.c.payload['imdb_id'].as_string(),'')
    strong = or_(and_(nc.c.tmdb_id!='', kk.c.tmdb_id==nc.c.tmdb_id),
                 and_(nc_imdb!='', kk_imdb==nc_imdb))
    return and_(or_(kk.c.kind=='', nc.c.kind=='', kk.c.kind==nc.c.kind),
        or_(kk.c.tmdb_id=='',nc.c.tmdb_id=='',kk.c.tmdb_id==nc.c.tmdb_id),
        or_(kk_imdb=='',nc_imdb=='',kk_imdb==nc_imdb),
        kk.c.season.is_not_distinct_from(nc.c.season),
        or_(kk.c.kind!='movie',nc.c.kind!='movie',strong,kk.c.sequel.is_not_distinct_from(nc.c.sequel)))


def same_title(kk, nc, provider='kk', *, postgres=False):
    left = SourceTitle.__table__.alias('kt')
    right = SourceTitle.__table__.alias('nt')
    # Find the small indexed title candidate set FIRST. Correlating an EXISTS
    # per primary row otherwise scans the whole provider for every missing-ID film.
    candidates=select(left.c.slug).select_from(left.join(right,left.c.title==right.c.title)).where(
        left.c.provider==provider,right.c.provider=='nc',right.c.slug==nc.c.slug).correlate(nc)
    # PG may otherwise re-evaluate the semi-join for each candidate in a year.
    # An array of slugs for this one NC row supports a (provider,slug) index lookup.
    if postgres:
        return kk.c.slug == any_(func.array(candidates.scalar_subquery()))
    return kk.c.slug.in_(candidates)


def deduplicate(factory, *, all=False, slugs=None):
    table = SourceItem.__table__
    kk = table.alias('primary_item')
    base = and_(kk.c.provider=='kk',kk.c.present.is_(True),compatible_sql(kk,table))
    title = same_title(kk,table,postgres=factory.kw['bind'].dialect.name=='postgresql')
    rules = [
        ('tmdb',and_(table.c.tmdb_id!='',table.c.tmdb_type!='',kk.c.tmdb_id==table.c.tmdb_id,kk.c.tmdb_type==table.c.tmdb_type)),
        ('imdb',and_(table.c.imdb_id!='',kk.c.imdb_id==table.c.imdb_id)),
        ('slug_year',and_(table.c.year.is_not(None),kk.c.year==table.c.year,kk.c.norm_slug==table.c.norm_slug)),
        ('title_year',and_(table.c.year.is_not(None),kk.c.year==table.c.year,title))]
    cursor = ''
    processed = 0
    if all:
        with factory() as db, db.begin():
            db.execute(update(table).where(table.c.provider=='nc').values(status='pending'))
    while True:
        with factory() as db, db.begin():
            where = [table.c.provider=='nc',table.c.status=='pending',table.c.slug>cursor]
            if slugs is not None:
                where.append(table.c.slug.in_(slugs))
            batch = list(db.scalars(select(table.c.slug).where(*where).order_by(table.c.slug).limit(BATCH)))
            if not batch:
                break
            work = and_(table.c.provider=='nc',table.c.status=='pending',table.c.slug.in_(batch))
            for method, condition in rules:
                winner = select(kk.c.slug).where(base,condition).order_by(
                    kk.c.modified.desc().nulls_last(),kk.c.slug.asc()).limit(1).correlate(table).scalar_subquery()
                db.execute(update(table).where(work,winner.is_not(None)).values(status='duplicate',matched_to=winner,
                    match_method=case((table.c.detail_attempted_at.is_not(None),'detail'),else_=method),dirty=True))
            near_year = or_(table.c.year.is_(None),kk.c.year.is_(None),func.abs(kk.c.year-table.c.year)<=1)
            ambiguous = exists(select(literal(1)).select_from(kk).where(base,title,near_year)).correlate(table)
            db.execute(update(table).where(work,ambiguous).values(status='ambiguous',matched_to=None,match_method=None,dirty=True))
            db.execute(update(table).where(work).values(status='included',matched_to=None,match_method=None,dirty=True))
        cursor = batch[-1]
        processed += len(batch)
        log.info('Dedup checkpoint phase=kk-vs-nc processed=%s',processed)
    deduplicate_secondary(factory)
    return {'processed':processed, **dedup_counts(factory)}


def deduplicate_secondary(factory):
    """Stable NC representatives after KK matching, with bounded keyset pages.

    Process newest then slug, so a candidate is already decided before it can hide
    another row. This avoids transitive merges through conflicting identifiers.
    matched_to stays reserved for KK; NC-only duplicate aliases keep their own URL.
    """
    t=SourceItem.__table__;candidate=t.alias('nc_candidate')
    title=same_title(candidate,t,'nc',postgres=factory.kw['bind'].dialect.name=='postgresql')
    better=or_(and_(candidate.c.modified.is_not(None),t.c.modified.is_(None)),
        candidate.c.modified>t.c.modified,
        and_(candidate.c.modified.is_not_distinct_from(t.c.modified),candidate.c.slug<t.c.slug))
    base=and_(candidate.c.provider=='nc',candidate.c.present.is_(True),
        candidate.c.status.in_(['included','ambiguous']),compatible_sql(candidate,t),better)
    rules=[
        ('tmdb',and_(t.c.tmdb_id!='',t.c.tmdb_type!='',candidate.c.tmdb_id==t.c.tmdb_id,candidate.c.tmdb_type==t.c.tmdb_type)),
        ('imdb',and_(t.c.imdb_id!='',candidate.c.imdb_id==t.c.imdb_id)),
        ('slug_year',and_(t.c.year.is_not(None),candidate.c.year==t.c.year,candidate.c.norm_slug==t.c.norm_slug)),
        ('title_year',and_(t.c.year.is_not(None),candidate.c.year==t.c.year,title))]
    cursor=None
    inspected=0
    while True:
        with factory() as db,db.begin():
            query=select(t.c.slug,t.c.modified,t.c.tmdb_id,t.c.tmdb_type,t.c.imdb_id,t.c.year).where(t.c.provider=='nc',t.c.present.is_(True),
                t.c.status.in_(['included','ambiguous']))
            if cursor:
                stamp,slug=cursor
                if stamp is None:query=query.where(t.c.modified.is_(None),t.c.slug>slug)
                else:query=query.where(or_(t.c.modified<stamp,t.c.modified.is_(None),and_(t.c.modified==stamp,t.c.slug>slug)))
            batch=db.execute(query.order_by(t.c.modified.desc().nulls_last(),t.c.slug).limit(BATCH)).all()
            if not batch:return
            # Fetch first candidates in batches, not one remote roundtrip per rule per film.
            # A winner hidden earlier in this page cannot represent another title.
            candidates=[]
            for method,condition in rules:
                keys=[r.slug for r in batch if (r.tmdb_id and r.tmdb_type if method=='tmdb'
                    else r.imdb_id if method=='imdb' else r.year is not None)]
                if not keys:continue
                winner=select(candidate.c.slug).where(base,condition).order_by(
                    candidate.c.modified.desc().nulls_last(),candidate.c.slug).limit(1).correlate(t).scalar_subquery()
                found=dict(db.execute(select(t.c.slug,winner).where(t.c.provider=='nc',t.c.slug.in_(keys))).all())
                candidates.append((method,condition,found))
            hidden={}
            for row in batch:
                for method,condition,found in candidates:
                    match=found.get(row.slug)
                    if match in hidden:
                        alternate=select(candidate.c.slug).where(base,condition,candidate.c.slug.not_in(list(hidden))).order_by(
                            candidate.c.modified.desc().nulls_last(),candidate.c.slug).limit(1).correlate(t).scalar_subquery()
                        match=db.scalar(select(alternate).select_from(t).where(t.c.provider=='nc',t.c.slug==row.slug))
                    if match:
                        hidden[row.slug]=method
                        break
            if hidden:
                db.execute(update(t).where(t.c.provider=='nc',t.c.slug.in_(hidden)).values(
                    status='duplicate',matched_to=None,match_method=case(hidden,value=t.c.slug),dirty=True))
            cursor=(batch[-1][1],batch[-1][0])
        inspected+=len(batch)
        log.info('Dedup checkpoint phase=nc-only inspected=%s',inspected)


def dedup_counts(factory):
    with factory() as db:
        rows = db.execute(select(SourceItem.provider,SourceItem.status,func.count()).group_by(SourceItem.provider,SourceItem.status)).all()
    result = {'sources':{'kk':0,'nc':0},'duplicates':0,'ambiguous':0,'pending':0}
    for provider,status,count in rows:
        result['sources'][provider] += count
        if status in ('duplicate','ambiguous','pending'):
            result['duplicates' if status=='duplicate' else status] += count
    return result


async def resolve_ambiguous(client, factory, *, limit=50, config=settings):
    guard = SourceGuard(factory,'nc',config)
    guard.attach(client)
    with factory() as db:
        slugs = list(db.scalars(select(SourceItem.slug).where(SourceItem.provider=='nc',
            SourceItem.status=='ambiguous',SourceItem.detail_attempted_at.is_(None))
            .order_by(SourceItem.slug).limit(max(0,min(limit,1000)))))
    resolved = []
    for slug in slugs:
        try:
            detail = await guard.call(client,lambda:client.detail(slug))
        except Exception as error:
            if getattr(error,'status_code',None)!=404:raise
            with factory() as db,db.begin():
                db.get(SourceItem,('nc',slug)).detail_attempted_at=now()
            continue
        with factory() as db, db.begin():
            old = db.get(SourceItem,('nc',slug))
            if not old or old.status!='ambiguous':
                continue
            # Retain the listing clock so an unchanged listing does not erase the IDs.
            detail = detail.model_copy(update={'slug':slug,'modified_at':old.payload.get('modified_at','')})
            stage_card(db,'nc',detail,now(),force=True)
            db.get(SourceItem,('nc',slug)).detail_attempted_at=now()
        resolved.append(slug)
    result = await asyncio.to_thread(deduplicate,factory,slugs=resolved)
    return {'detailsRequested':len(slugs),**result}
