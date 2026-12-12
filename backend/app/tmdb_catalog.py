"""Resolve collected source cards to TMDB, never enumerate the whole TMDB catalog.

Only conservative unique matches become canonical cards. Provider URLs/public IDs
remain separate. All expensive calls run in the offline job, not movie-page requests.
"""
import hashlib
import json
import logging
import re
from datetime import timedelta
from sqlalchemy import select, or_, and_, exists, case, update
from .config import settings
from .db import SourceItem, TmdbItem, TmdbLookup, insert_for, now
from .identity import title_keys, kind, season, sequel, fold, normalize_title
from .ingest import timestamp
from .kkphim import KKPhimClient
from .schemas import MovieCard
from .source_policy import SourceGuard, utc
from fastapi import HTTPException


class RedactTmdbKey(logging.Filter):
    def filter(self, record):
        message = record.getMessage()
        if 'api_key=' in message:
            record.msg = re.sub(r'([?&]api_key=)[^&\s\x22\x27]+', r'\1[REDACTED]', message)
            record.args = ()
        return True


class TmdbClient(KKPhimClient):
    def __init__(self, key, transport=None):
        super().__init__('https://api.themoviedb.org/3', transport)
        key=key.strip()
        self.http.params = {'language':'vi-VN'}
        if key.startswith('eyJ') and key.count('.')==2:
            self.http.headers['Authorization']='Bearer '+key
        else:
            self.http.params={'api_key':key,'language':'vi-VN'}
        self.rate_interval = 0 if transport is not None else settings.tmdb_rate_seconds
        logger = logging.getLogger('httpx')
        if not any(isinstance(f,RedactTmdbKey) for f in logger.filters):
            logger.addFilter(RedactTmdbKey())


async def cached_lookup(client, factory, path, params=None, config=settings):
    # Credentials are http-client parameters, never stored in lookup keys or payloads.
    digest = hashlib.sha256(json.dumps([path,params or {}],sort_keys=True).encode()).hexdigest()
    with factory() as db:
        row = db.get(TmdbLookup,digest)
        ttl=timedelta(days=min(config.tmdb_cache_days,1) if path.startswith(('/search/','/find/')) else config.tmdb_cache_days)
        if row and (not row.payload or row.payload.get('results')==[]):
            ttl=min(ttl,timedelta(hours=6))
        if row and utc(row.updated_at) > now()-ttl:
            return row.payload
    try:
        result = await client.get(path, params, detail=True)
    except HTTPException as error:
        if error.status_code != 404:
            raise
        result = {}
    if isinstance(result,dict):
        result.pop('episodes',None)  # TMDB episode inventories are not an index either.
        if result.get('id'):
            keep={'id','title','name','original_title','original_name','release_date','first_air_date','air_date',
                  'poster_path','backdrop_path','overview','genres','production_countries','runtime','episode_run_time',
                  'external_ids','imdb_id','credits','videos','season_number','vote_average','vote_count'}
            result={k:v for k,v in result.items() if k in keep}
        if 'videos' in result:
            result['videos']={'results':[v for v in result['videos'].get('results',[])
                if v.get('site')=='YouTube' and v.get('type')=='Trailer'][:10]}
        if 'results' in result:result['results']=result['results'][:20]
        if 'credits' in result:
            result['credits']={'cast':result['credits'].get('cast',[])[:20],
                'crew':[c for c in result['credits'].get('crew',[]) if c.get('job')=='Director'][:20]}
    with factory() as db, db.begin():
        stmt = insert_for(db,TmdbLookup).values(cache_key=digest,payload=result,updated_at=now())
        db.execute(stmt.on_conflict_do_update(index_elements=['cache_key'],set_={'payload':result,'updated_at':now()}))
    return result


def metadata(show, series_season, media_type, tmdb_id, part):
    title = show.get('title') or show.get('name') or ''
    original = show.get('original_title') or show.get('original_name') or ''
    data = series_season or show
    if media_type=='tv':
        title = title+' (Phần '+str(part)+')'
    date = data.get('air_date') or show.get('release_date') or show.get('first_air_date') or ''
    year = int(date[:4]) if re.match(r'^\d{4}',date) else None
    genre_slugs={28:'hanh-dong',12:'phieu-luu',16:'hoat-hinh',35:'hai-huoc',80:'hinh-su',99:'tai-lieu',18:'chinh-kich',
        10751:'gia-dinh',14:'vien-tuong',36:'lich-su',27:'kinh-di',10402:'am-nhac',9648:'bi-an',10749:'tinh-cam',
        878:'khoa-hoc',53:'gay-can',10752:'chien-tranh',37:'mien-tay',10759:'hanh-dong',10765:'khoa-hoc'}
    genres = [{'name':t['name'],'slug':genre_slugs.get(t.get('id'),fold(t['name']).replace(' ','-'))} for t in show.get('genres',[]) if t.get('name')]
    country_slugs={'VN':'viet-nam','US':'au-my','GB':'anh','CN':'trung-quoc','KR':'han-quoc','JP':'nhat-ban','TW':'dai-loan',
        'HK':'hong-kong','TH':'thai-lan','IN':'an-do','FR':'phap','DE':'duc','CA':'canada','AU':'uc','ES':'tay-ban-nha','IT':'y'}
    countries = [{'name':t.get('name') or t['iso_3166_1'],'slug':country_slugs.get(t['iso_3166_1'],fold(t.get('name') or t['iso_3166_1']).replace(' ','-'))}
                 for t in show.get('production_countries',[]) if t.get('iso_3166_1')]
    runtime = show.get('runtime') if media_type=='movie' else next(iter(show.get('episode_run_time',[])),None)
    trailer = next((v for v in show.get('videos',{}).get('results',[]) if v.get('site')=='YouTube' and
                    v.get('type')=='Trailer' and re.fullmatch(r'[A-Za-z0-9_-]{11}',v.get('key',''))),None)
    cast = show.get('credits',{}).get('cast',[])[:20]
    crew = show.get('credits',{}).get('crew',[])
    image = lambda path: 'https://image.tmdb.org/t/p/original'+path if isinstance(path,str) and re.fullmatch(r'/[A-Za-z0-9_.-]+',path) else ''
    result = dict(name=title,origin_name=original,year=year,tmdb_id=str(tmdb_id),tmdb_type=media_type,
        tmdb_season=part if media_type=='tv' else None,imdb_id=show.get('external_ids',{}).get('imdb_id') or show.get('imdb_id') or '',
        poster_url=image(data.get('poster_path') or show.get('poster_path')),
        thumb_url=image(show.get('backdrop_path') or data.get('poster_path') or show.get('poster_path')),
        type='hoathinh' if any(t.get('id')==16 for t in show.get('genres',[])) else 'series' if media_type=='tv' else 'single',
        category=genres,country=countries,time=(str(runtime)+' phút'+('/tập' if media_type=='tv' else '')) if runtime else '',
        rating=show.get('vote_average') if show.get('vote_count',0)>0 and 0<show.get('vote_average',0)<=10 else None,
        rating_source='TMDB' if show.get('vote_count',0)>0 and 0<show.get('vote_average',0)<=10 else '',
        trailer_url='https://www.youtube.com/watch?v='+trailer['key'] if trailer else '',
        content=data.get('overview') or show.get('overview') or '',
        actor=[t['name'] for t in cast if t.get('name')],
        director=[t['name'] for t in crew if t.get('job')=='Director' and t.get('name')])
    return result


async def fetch_metadata(client, factory, media_type, tmdb_id, part, config=settings):
    part = int(part) if media_type=='tv' and part is not None else 1 if media_type=='tv' else -1
    with factory() as db:
        existing = db.get(TmdbItem,(media_type,str(tmdb_id),part))
        if existing and utc(existing.updated_at)>now()-timedelta(days=config.tmdb_cache_days):
            return existing.payload
    show = await cached_lookup(client,factory,f'/{media_type}/{tmdb_id}',
                               {'append_to_response':'credits,videos,external_ids'},config)
    if not show.get('id') or str(show['id'])!=str(tmdb_id):
        return None
    data = None
    if media_type=='tv':
        data = await cached_lookup(client,factory,f'/tv/{tmdb_id}/season/{part}',config=config)
        if data.get('season_number')!=part:
            return None
    payload = metadata(show,data,media_type,tmdb_id,part)
    with factory() as db, db.begin():
        stmt = insert_for(db,TmdbItem).values(media_type=media_type,tmdb_id=str(tmdb_id),season=part,payload=payload,updated_at=now())
        db.execute(stmt.on_conflict_do_update(index_elements=['media_type','tmdb_id','season'],set_={'payload':payload,'updated_at':now()}))
    return payload


def candidate_matches(card, candidate, media_type, *, check_year=True):
    if kind(card) and kind(card)!=media_type:
        return False
    date = candidate.get('release_date') or candidate.get('first_air_date') or ''
    year = int(date[:4]) if re.match(r'^\d{4}',date) else None
    # Missing/adjacent years are not automatically asserted to be the same movie.
    if check_year and (not card.year or card.year!=year):
        return False
    title = candidate.get('title') or candidate.get('name') or ''
    original = candidate.get('original_title') or candidate.get('original_name') or ''
    probe = MovieCard(slug='',name=title,origin_name=original,tmdb_type=media_type)
    if media_type=='movie' and sequel(card)!=sequel(probe):
        return False
    return bool(set(title_keys(card)) & set(title_keys(probe)))


async def resolve_one(card, client, factory, config=settings):
    media_type = kind(card)
    part = season(card)
    if card.tmdb_id.isdigit() and media_type:
        data = await fetch_metadata(client,factory,media_type,card.tmdb_id,part,config)
        if data:
            if card.imdb_id and data.get('imdb_id') and card.imdb_id!=data['imdb_id']:
                return None,'ambiguous','conflicting_ids'
            return data,'matched','tmdb'
    if re.fullmatch(r'tt\d+',card.imdb_id):
        found = await cached_lookup(client,factory,'/find/'+card.imdb_id,{'external_source':'imdb_id'},config)
        candidates = [(t,m) for t,k in [('movie','movie_results'),('tv','tv_results')]
                      for m in found.get(k,[]) if not media_type or media_type==t]
        if len(candidates)==1:
            typ, item = candidates[0]
            data = await fetch_metadata(client,factory,typ,item['id'],part,config)
            if data and (not card.tmdb_id or str(item['id'])==card.tmdb_id):
                return data,'matched','imdb'
        if candidates:
            return None,'ambiguous','imdb'
    candidates = {}
    query = normalize_title(card.origin_name.split('/')[0].strip() or card.name)
    # Search the type-specific, first result page only. Never import TMDB-only films.
    for typ in ([media_type] if media_type else ['movie','tv']):
        result = await cached_lookup(client,factory,'/search/'+typ,{'query':query,'page':1},config)
        for item in result.get('results',[]):
            if card.tmdb_id and str(item.get('id'))!=card.tmdb_id:
                continue
            if candidate_matches(card,item,typ,check_year=typ!='tv'):
                candidates[(typ,str(item['id']))] = item
    # A TV source year often refers to its season, not the show's first air date.
    # Inspect at most three exact-title TV candidates; missing years stay ambiguous.
    tv_matches={}
    if card.year and 0<len(candidates)<=3:
        for (typ,ident),item in candidates.items():
            if typ!='tv':
                tv_matches[(typ,ident)]=item;continue
            data=await fetch_metadata(client,factory,typ,ident,part,config)
            if data and data.get('year')==card.year:
                tv_matches[(typ,ident)]=item
        candidates=tv_matches
    if len(candidates)==1 and card.year:
        typ, ident = next(iter(candidates))
        data = await fetch_metadata(client,factory,typ,ident,part,config)
        if data and (not card.imdb_id or not data.get('imdb_id') or data['imdb_id']==card.imdb_id):
            return data,'matched','title_year'
    return None,'ambiguous' if candidates else 'unmatched','title_year'


async def resolve_tmdb(factory, *, client=None, limit=None, retry=False, config=settings):
    if client is None and not config.tmdb_key:
        return {'resolved':0,'waitingForKey':True}
    own_client = client is None
    client = client or TmdbClient(config.tmdb_key)
    SourceGuard(factory,'tmdb',config).attach(client)
    total = 0
    try:
        with factory() as db:
            linked=exists(select(TmdbItem.tmdb_id).where(TmdbItem.media_type==SourceItem.tmdb_ref_type,
                TmdbItem.tmdb_id==SourceItem.tmdb_ref_id,TmdbItem.season==SourceItem.tmdb_ref_season))
            where = or_(SourceItem.tmdb_status=='pending',and_(SourceItem.tmdb_status=='matched',~linked))
            if retry:
                where = or_(where,SourceItem.tmdb_checked_at < now()-timedelta(days=config.tmdb_retry_days))
            rows = db.execute(select(SourceItem.provider,SourceItem.slug,SourceItem.payload).where(where,SourceItem.present.is_(True))
                              .order_by(case((SourceItem.tmdb_status=='pending',0),else_=1),SourceItem.tmdb_checked_at.asc().nulls_first(),
                                        SourceItem.provider,SourceItem.slug).limit(max(0,min(limit if limit is not None else config.tmdb_resolve_limit,5000)))).all()
        for provider,slug,payload in rows:
            card = MovieCard(**payload)
            data,status,method = await resolve_one(card,client,factory,config)
            with factory() as db, db.begin():
                row = db.get(SourceItem,(provider,slug))
                row.tmdb_status,row.tmdb_method,row.tmdb_checked_at,row.dirty = status,method,now(),True
                if data:
                    row.tmdb_ref_type,row.tmdb_ref_id = data['tmdb_type'],data['tmdb_id']
                    row.tmdb_ref_season = data['tmdb_season'] if data['tmdb_type']=='tv' else -1
                else:
                    row.tmdb_ref_type=row.tmdb_ref_id=row.tmdb_ref_season=None
            total += 1
        return {'resolved':total,'waitingForKey':False}
    finally:
        if own_client:
            await client.close()
