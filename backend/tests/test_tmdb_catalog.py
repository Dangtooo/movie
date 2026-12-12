import asyncio
import logging
from datetime import datetime, timezone
import httpx
from sqlalchemy import select,func
from sqlalchemy.orm import sessionmaker
from app.config import Settings
from app.db import SourceItem,TmdbItem,TmdbLookup
from app.schemas import MovieCard
from app.ingest import stage_card
from app.tmdb_catalog import resolve_tmdb,TmdbClient


def setup(database, *cards):
    factory=sessionmaker(database)
    with factory() as db,db.begin():
        for provider,card in cards:stage_card(db,provider,card,datetime.now(timezone.utc))
    return factory


def card(slug,**extra):
    return MovieCard(slug=slug,name=extra.pop('name','Film'),year=extra.pop('year',2025),type=extra.pop('type','single'),
                     tmdb_type=extra.pop('tmdb_type','movie'),**extra)


def cfg():return Settings(_env_file=None,tmdb_key='',tmdb_rate_seconds=0,kkphim_rate_seconds=0,nguonc_rate_seconds=0)


def movie(id=5,**extra):
    return {'id':id,'title':'Tên TMDB','original_title':'Film','release_date':'2025-01-01','overview':'Official overview',
            'poster_path':'/poster.jpg','backdrop_path':'/back.jpg','vote_average':7.6,'vote_count':10,
            'runtime':120,'genres':[{'id':28,'name':'Hành động'}],'production_countries':[{'iso_3166_1':'VN','name':'Vietnam'}],
            'external_ids':{'imdb_id':'tt5'},'credits':{'cast':[{'name':'Actor'}],'crew':[{'job':'Director','name':'Director'}]},**extra}


def test_claimed_ids_share_persistent_metadata_cache_and_no_key_logs(database,caplog):
    factory=setup(database,('kk',card('a',tmdb_id='5')),('nc',card('b',tmdb_id='5')))
    calls=[]
    def handle(request):calls.append(request);return httpx.Response(200,json=movie())
    async def run():
        client=TmdbClient('never-log-this-key',httpx.MockTransport(handle))
        with caplog.at_level(logging.INFO,logger='httpx'):
            result=await resolve_tmdb(factory,client=client,config=cfg())
        assert result['resolved']==2 and len(calls)==1
        assert 'never-log-this-key' not in caplog.text
        assert 'api_key=[REDACTED]' in caplog.text and 's-key' not in caplog.text
        with factory() as db:
            assert db.get(SourceItem,('nc','b')).tmdb_ref_id=='5'
            payload=db.get(TmdbItem,('movie','5',-1)).payload
            assert payload['name']=='Tên TMDB' and payload['actor']==['Actor']
            assert 'episodes' not in payload and payload['rating']==7.6
            assert 'never-log-this-key' not in str(db.scalar(select(TmdbLookup)).payload)
        await client.close()
    asyncio.run(run())


def test_movie_and_tv_seasons_have_distinct_canonical_ids(database):
    factory=setup(database,('kk',card('s1',type='series',tmdb_type='tv',tmdb_id='9',tmdb_season=1)),
                  ('nc',card('s2',type='series',tmdb_type='tv',tmdb_id='9',tmdb_season=2)))
    def handle(request):
        if '/season/' in request.url.path:
            part=int(request.url.path.rsplit('/',1)[-1]);return httpx.Response(200,json={'season_number':part,'air_date':'2025-01-01','overview':'Season '+str(part)})
        return httpx.Response(200,json={'id':9,'name':'Series','original_name':'Series','first_air_date':'2020-01-01'})
    async def run():
        client=TmdbClient('test-key',httpx.MockTransport(handle))
        await resolve_tmdb(factory,client=client,config=cfg())
        with factory() as db:
            assert db.get(SourceItem,('kk','s1')).tmdb_ref_season==1
            assert db.get(SourceItem,('nc','s2')).tmdb_ref_season==2
            assert db.scalar(select(func.count()).select_from(TmdbItem))==2
        await client.close()
    asyncio.run(run())


def test_search_requires_unique_exact_title_year_and_conflicting_ids_stay_unresolved(database):
    factory=setup(database,('kk',card('unique')),('nc',card('conflict',tmdb_id='5',imdb_id='tt999')),
                  ('nc',card('ambiguous',name='Twins')),('nc',card('old',year=2000)))
    def handle(request):
        if request.url.path.endswith('/search/movie'):
            name=request.url.params['query']
            rows=[{'id':5,'title':'Film','original_title':'Film','release_date':'2025-01-01'}]
            if name=='twins':rows=[{'id':x,'title':'Twins','release_date':'2025-01-01'} for x in [1,2]]
            return httpx.Response(200,json={'results':rows})
        return httpx.Response(200,json=movie())
    async def run():
        client=TmdbClient('test-key',httpx.MockTransport(handle))
        await resolve_tmdb(factory,client=client,config=cfg())
        with factory() as db:
            assert db.get(SourceItem,('kk','unique')).tmdb_status=='matched'
            assert db.get(SourceItem,('nc','conflict')).tmdb_status=='ambiguous'
            assert db.get(SourceItem,('nc','ambiguous')).tmdb_status=='ambiguous'
            assert db.get(SourceItem,('nc','old')).tmdb_status=='unmatched'
        await client.close()
    asyncio.run(run())


def test_tv_search_checks_season_year_not_only_series_first_air_year(database):
    factory=setup(database,('nc',card('season2',name='Series (Phần 2)',type='series',tmdb_type='tv',tmdb_season=2)))
    def handle(request):
        if request.url.path.endswith('/search/tv'):
            assert request.url.params['query']=='series'
            return httpx.Response(200,json={'results':[{'id':9,'name':'Series','original_name':'Series','first_air_date':'2020-01-01'}]})
        if '/season/' in request.url.path:
            return httpx.Response(200,json={'season_number':2,'air_date':'2025-01-01','episodes':[{'id':123}]})
        return httpx.Response(200,json={'id':9,'name':'Series','original_name':'Series','first_air_date':'2020-01-01'})
    async def run():
        client=TmdbClient('test-key',httpx.MockTransport(handle))
        await resolve_tmdb(factory,client=client,config=cfg())
        with factory() as db:
            item=db.get(SourceItem,('nc','season2'))
            assert item.tmdb_status=='matched' and item.tmdb_ref_season==2
            assert all('episodes' not in r.payload for r in db.scalars(select(TmdbLookup)))
        await client.close()
    asyncio.run(run())


def test_read_access_token_uses_bearer_header_not_query_string():
    token='eyJfixture.payload.signature'
    seen=[]
    def handle(request):
        seen.append(request)
        return httpx.Response(200,json={'images':{}})
    async def run():
        client=TmdbClient(token,httpx.MockTransport(handle))
        await client.get('/configuration')
        assert seen[0].headers['Authorization']=='Bearer '+token
        assert 'api_key' not in seen[0].url.params
        assert token not in str(seen[0].url)
        await client.close()
    asyncio.run(run())


def test_missing_key_does_not_call_network_or_hide_pending_source(database):
    factory=setup(database,('nc',card('a')))
    result=asyncio.run(resolve_tmdb(factory,config=cfg()))
    assert result['waitingForKey']
    with factory() as db:assert db.get(SourceItem,('nc','a')).tmdb_status=='pending'
