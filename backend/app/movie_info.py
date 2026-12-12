"""Persistent public metadata. Never copy a detail response or episode URLs verbatim."""
from datetime import timedelta
from sqlalchemy import and_, or_, select
from .db import CatalogCache as Cache, CatalogEntry as Entry, CatalogState, insert_for, now
from .schemas import MovieCard, MovieDetail

NAMESPACE = 'movie-info-v1'
FIELDS = ('content','actor','director','status','episode_total','time','trailer_url','age_rating',
          'rating','rating_source','category','country','type','lang','quality','episode_current')


def query():
    return (select(Entry, Cache.payload).outerjoin(Cache, and_(Cache.generation==NAMESPACE,
        Cache.provider==Entry.provider, Cache.cache_key==Entry.source_slug))
        .where(Entry.generation==select(CatalogState.generation).where(CatalogState.key=='active').scalar_subquery()))


def movie_info(db, slug):
    row=db.execute(query().where(Entry.public_slug==slug).limit(1)).first()
    if not row:return None
    entry,extra=row
    extra=extra or {}
    card=MovieCard(**entry.payload).model_dump()
    for key in FIELDS:
        if extra.get(key) and (not card.get(key) or key in ('content','actor','director','episode_total','status')):
            card[key]=extra[key]
    return {**card,'slug':slug,'provider':entry.provider,'sourceSlug':entry.source_slug,
            'infoReady':bool(extra.get('ready'))}


def with_hero_info(db,home):
    slugs=[m['slug'] for m in home.get('hero',[])][:6]
    if not slugs:return home
    extras={e.public_slug:data for e,data in db.execute(query().where(Entry.public_slug.in_(slugs))) if data}
    return {**home,'hero':[{**m,**{k:v for k,v in extras.get(m['slug'],{}).items()
        if k in ('content','trailer_url','backdrops') and v}} for m in home['hero']]}


def metadata(detail: MovieDetail, base):
    values=detail.model_dump(include=set(FIELDS),exclude_defaults=True)
    return {k:v for k,v in values.items() if v and (not base.get(k) or k in ('content','actor','director','episode_total','status'))}


def remember_verified(db,detail):
    # Only trusted server validation results, never a browser-supplied movie.
    entry=db.scalar(select(Entry).where(Entry.generation==select(CatalogState.generation)
        .where(CatalogState.key=='active').scalar_subquery(),Entry.public_slug==detail.slug).limit(1))
    if not entry or db.get(Cache,(NAMESPACE,entry.provider,entry.source_slug)):return
    if db.bind.dialect.name=='postgresql':
        from sqlalchemy import text
        from .config import settings
        if db.scalar(text('SELECT pg_database_size(current_database())'))>=settings.movie_info_max_mib*1024**2:return
    stmt=insert_for(db,Cache).values(generation=NAMESPACE,provider=entry.provider,
        cache_key=entry.source_slug,payload={**metadata(detail,entry.payload),'ready':True},updated_at=now())
    db.execute(stmt.on_conflict_do_nothing(index_elements=['generation','provider','cache_key']))


def save(db,provider,slug,data):
    values=dict(generation=NAMESPACE,provider=provider,cache_key=slug,payload=data,updated_at=now())
    stmt=insert_for(db,Cache).values(**values)
    db.execute(stmt.on_conflict_do_update(index_elements=['generation','provider','cache_key'],
        set_={'payload':data,'updated_at':values['updated_at']}))


def candidates(db,provider,limit):
    home=db.get(CatalogState,'home')
    heroes=[m['slug'] for m in (home.stats if home else {}).get('hero',[])][:6]
    hero=Entry.public_slug.in_(heroes)
    # updated_at is the durable per-title checkpoint. A temporarily missing title
    # moves behind untouched titles and becomes eligible again after a day.
    due=or_(Cache.cache_key.is_(None),
            and_(Cache.payload['ready'].as_boolean().is_(False),Cache.updated_at<now()-timedelta(days=1)),
            and_(Entry.modified_at>Cache.updated_at,Cache.updated_at<now()-timedelta(hours=6)),
            and_(hero,Entry.provider=='kk',Cache.payload['artChecked'].as_boolean().is_not(True)))
    rows=db.execute(query().where(Entry.included,Entry.provider==provider,due)
        .order_by(hero.desc(),Cache.updated_at.asc().nulls_first(),Entry.modified_at.desc(),Entry.source_slug)
        .limit(limit))
    return [(e.source_slug,e.payload,old or {},e.public_slug in heroes) for e,old in rows]
