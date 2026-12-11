import asyncio
from copy import deepcopy
from datetime import datetime, timezone, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock
import pytest
import httpx
from sqlalchemy import select, func, inspect, text
from sqlalchemy.orm import sessionmaker
from app.config import Settings, settings
from app.db import SourceItem, SourceTitle, CatalogState, TmdbItem, CatalogEntry, now
from app.schemas import MovieCard, MovieDetail, MovieList, Pagination
from app.ingest import stage_card, ingest_provider, checkpoint, seed_legacy
from app.dedup import deduplicate, resolve_ambiguous
from app.identity import MovieMatcher, normalize_title, normalized_identity
from app.source_policy import SourceGuard, SourceCooldown
from app.kkphim import KKPhimClient, UpstreamError
from app.nguonc import NguonCClient
from app.catalog import CatalogStore, UnifiedCatalog
from app.catalog_publish import publish, readiness, canonical_detail
from app.catalog_sync import entry, sync_once

T=datetime(2026,1,20,tzinfo=timezone.utc)


def card(slug, **extra):
    return MovieCard(slug=slug,name=extra.pop('name',slug),year=extra.pop('year',2025),
        type=extra.pop('type','single'),tmdb_type=extra.pop('tmdb_type','movie'),
        modified_at=extra.pop('modified_at',(T-timedelta(days=2)).isoformat()),**extra)


def config(**extra):
    return Settings(_env_file=None,kkphim_rate_seconds=0,nguonc_rate_seconds=0,tmdb_rate_seconds=0,tmdb_key='',**extra)


def add(factory, provider, *cards):
    with factory() as db,db.begin():
        for movie in cards:stage_card(db,provider,movie,T)


class Feed:
    def __init__(self,pages):self.pages=pages;self.calls=[];self.fail=None
    async def listing(self,page=1,**params):
        self.calls.append(page)
        if page==self.fail:raise HTTPException(503,'temporary')
        return MovieList(items=self.pages[page-1],pagination=Pagination(currentPage=page,totalPages=len(self.pages)))

from fastapi import HTTPException


@pytest.mark.parametrize('changes,matched',[
    ({},True),({'tmdb_season':2},False),({'tmdb_season':0},False),({'tmdb_id':'different'},False),
    ({'imdb_id':'tt999'},False),({'imdb_id':'invalid'},False),({'tmdb_type':'movie','type':'single'},False)])
def test_sql_equivalence_kind_ids_seasons(database,changes,matched):
    factory=sessionmaker(database)
    first=card('primary',name='Series (Phần 1)',type='series',tmdb_type='tv',tmdb_id='1',imdb_id='tt100',tmdb_season=1)
    second=first.model_copy(update={'slug':'nc',**changes})
    add(factory,'kk',first);add(factory,'nc',second)
    deduplicate(factory)
    with factory() as db:assert (db.get(SourceItem,('nc','nc')).status=='duplicate') is matched
    matcher=MovieMatcher();matcher.add(first)
    assert bool(matcher.find(second)) is matched


def test_normalized_titles_aliases_and_movie_sequels(database):
    factory=sessionmaker(database)
    assert normalize_title('X (Phần 1) Vietsub [1080p]')=='x'
    from app.identity import compatible
    assert not compatible(card('one',name='Film (Part I)'),card('two',name='Film (Part II)'))
    primary=card('primary',name='X (Phần 1)',type='series',tmdb_type='tv')
    add(factory,'kk',primary,card('movie-one',name='Film (Phần 1)'))
    add(factory,'nc',card('alias',name='X Vietsub',type='series',tmdb_type='tv'),card('movie-two',name='Film (Phần 2)'))
    deduplicate(factory)
    with factory() as db:
        assert db.get(SourceItem,('nc','alias')).match_method=='title_year'
        assert db.get(SourceItem,('nc','movie-two')).status=='included'


def test_slug_year_and_stable_priority_and_ambiguity(database):
    factory=sessionmaker(database)
    first=card('a',name='Other',tmdb_id='10')
    newer=first.model_copy(update={'slug':'z','modified_at':T.isoformat()})
    add(factory,'kk',first,newer,card('same-slug',name='Original'),card('unclear',name='Near',year=2024))
    add(factory,'nc',card('nc',name='Else',tmdb_id='10'),card('same-slug',name='Translation'),card('near',name='Near',year=2025))
    deduplicate(factory)
    with factory() as db:
        assert db.get(SourceItem,('nc','nc')).matched_to=='z'
        assert db.get(SourceItem,('nc','same-slug')).match_method=='slug_year'
        assert db.get(SourceItem,('nc','near')).status=='ambiguous'
    before=deduplicate(factory,all=True)
    after=deduplicate(factory,all=True)
    assert before==after


def test_ambiguous_detail_is_bounded_and_only_metadata_is_stored(database):
    factory=sessionmaker(database)
    add(factory,'kk',card('kk',name='Same',year=2024,tmdb_id='8'))
    add(factory,'nc',*[card('nc'+str(i),name='Same',year=2025) for i in range(3)])
    deduplicate(factory)
    client=SimpleNamespace(detail=AsyncMock(return_value=MovieDetail(**card('detail',name='Same',year=2024,tmdb_id='8').model_dump())))
    asyncio.run(resolve_ambiguous(client,factory,limit=1,config=config()))
    assert client.detail.await_count==1
    with factory() as db:
        resolved=db.get(SourceItem,('nc','nc0'))
        assert resolved.status=='duplicate' and resolved.match_method=='detail'
        assert 'episodes' not in resolved.payload


def test_ingest_resume_delta_and_full_only_disappearance(database):
    factory=sessionmaker(database)
    clock=[T]
    feed=Feed([[card('a')],[card('b')],[card('c')]])
    feed.fail=2
    with pytest.raises(HTTPException):asyncio.run(ingest_provider(feed,factory,'nc',config=config(),clock=lambda:clock[0]))
    assert checkpoint(factory,'nc')['next_page']==2
    feed.fail=None;feed.calls.clear()
    asyncio.run(ingest_provider(feed,factory,'nc',config=config(),clock=lambda:clock[0]))
    assert feed.calls==[2,3,1] # explicit head repair, not a restarted backfill
    clock[0]+=timedelta(days=1)
    feed.pages=[[card('new',modified_at=clock[0].isoformat()),card('a')],[card('b')]]
    feed.calls.clear()
    asyncio.run(ingest_provider(feed,factory,'nc',config=config(),clock=lambda:clock[0]))
    assert feed.calls==[1]
    with factory() as db:assert db.get(SourceItem,('nc','c')).present is True
    clock[0]+=timedelta(days=1)
    asyncio.run(ingest_provider(feed,factory,'nc',full=True,config=config(),clock=lambda:clock[0]))
    with factory() as db:
        assert db.get(SourceItem,('nc','c')).present is False
        assert db.scalar(select(func.count()).select_from(SourceItem))==4


def test_order_inversion_disables_delta_early_stop_without_full_fallback(database):
    factory=sessionmaker(database);feed=Feed([[card('a')]])
    asyncio.run(ingest_provider(feed,factory,'kk',config=config(),clock=lambda:T))
    old=checkpoint(factory,'kk')['watermark']
    feed.pages=[[card(str(i),modified_at=(T+timedelta(days=i)).isoformat()),card('old'+str(i))] for i in range(5)]
    # Inversions within each page, not a valid descending feed.
    feed.pages[0].reverse();feed.calls.clear()
    asyncio.run(ingest_provider(feed,factory,'kk',config=config(),clock=lambda:T+timedelta(days=10)))
    assert feed.calls==[1,2,3]
    assert checkpoint(factory,'kk')['watermark']==old
    assert checkpoint(factory,'kk')['order_error'] is True


@pytest.mark.parametrize('code',[403,429])
def test_persistent_cooldown_and_other_source_continues(database,code):
    factory=sessionmaker(database);clock=[T]
    calls=[]
    client=NguonCClient('https://test.invalid',httpx.MockTransport(lambda r:(calls.append(r),httpx.Response(code,headers={'Retry-After':'30000'}))[1]))
    async def run():
        with pytest.raises(HTTPException):await ingest_provider(client,factory,'nc',config=config(),clock=lambda:clock[0])
        restarted=NguonCClient('https://test.invalid',httpx.MockTransport(lambda r:(_ for _ in ()).throw(AssertionError('blocked network'))))
        with pytest.raises(SourceCooldown):await ingest_provider(restarted,factory,'nc',config=config(),clock=lambda:clock[0])
        other=Feed([[card('works')]])
        await ingest_provider(other,factory,'kk',config=config(),clock=lambda:clock[0])
        assert other.calls==[1,1]
        assert len(calls)==1
        assert SourceGuard(factory,'nc',config(),lambda:clock[0]).state()['cooldown_until']
        await client.close();await restarted.close()
    asyncio.run(run())


def test_consecutive_failure_threshold_survives_restart(database):
    factory=sessionmaker(database);client=Feed([[card('a')]]);client.fail=1
    for _ in range(5):
        with pytest.raises(HTTPException):asyncio.run(ingest_provider(client,factory,'nc',config=config(),clock=lambda:T))
    with pytest.raises(SourceCooldown):asyncio.run(ingest_provider(client,factory,'nc',config=config(),clock=lambda:T))
    assert len(client.calls)==5


@pytest.mark.parametrize('stamp',['2026-01-01T00:00:00Z','2026-01-01T07:00:00+07:00'])
def test_unchanged_modified_updates_only_seen_and_staging_contains_no_video(database,stamp):
    factory=sessionmaker(database)
    detail=MovieDetail(**card('a',modified_at=stamp).model_dump(),episodes=[])
    add(factory,'nc',detail)
    before=None
    with factory() as db:before=deepcopy(db.get(SourceItem,('nc','a')).payload)
    with factory() as db,db.begin():stage_card(db,'nc',detail.model_copy(update={'name':'do not overwrite'}),T+timedelta(days=1))
    with factory() as db:
        row=db.get(SourceItem,('nc','a'))
        assert row.payload==before and 'episodes' not in row.payload


def test_tmdb_publish_prefers_kk_preserves_aliases_and_active_generation(database):
    factory=sessionmaker(database)
    first=card('kk',tmdb_id='5');second=card('nc',tmdb_id='5')
    add(factory,'kk',first);add(factory,'nc',second)
    deduplicate(factory)
    with factory() as db,db.begin():
        db.add(CatalogState(key='staged_seed',generation='seed',stats={'legacy_complete':True}))
        db.add(TmdbItem(media_type='movie',tmdb_id='5',season=-1,payload={'name':'TMDB title','tmdb_id':'5','tmdb_type':'movie','tmdb_season':None,'content':'TMDB overview'}))
        for provider,slug in [('kk','kk'),('nc','nc')]:
            r=db.get(SourceItem,(provider,slug));r.tmdb_status='matched';r.tmdb_ref_type='movie';r.tmdb_ref_id='5';r.tmdb_ref_season=-1
    result=publish(factory)
    store=CatalogStore(factory)
    assert result['total']==1 and result['added']==0
    assert store.listing().items[0].name=='TMDB title'
    from app.catalog_sync import public_id
    alias=public_id(second)
    assert store.lookup(alias)['provider']=='nc'
    assert canonical_detail(factory,alias)['content']=='TMDB overview'
    generation=store.state()['generation']
    publish(factory)
    assert store.state()['generation']==generation
    assert store.lookup(alias)


def test_working_legacy_catalog_waits_for_resolution_and_explicit_activation(database):
    factory=sessionmaker(database);store=CatalogStore(factory)
    movie=card('existing')
    store.publish([entry(movie,'kk','legacy')],{'total':1,'added':0,'complete':True},'legacy')
    seed_legacy(factory)
    result=publish(factory)
    assert result['waitingForTmdb'] and store.state()['generation']=='legacy'
    assert store.listing().pagination.totalItems==1


def test_full_then_delta_request_counts_and_no_default_legacy_scan(database,monkeypatch,caplog):
    factory=sessionmaker(database)
    feed=Feed([[card('item-'+str(i))] for i in range(100)])
    with caplog.at_level('INFO',logger='uvicorn.error'):
        first=asyncio.run(ingest_provider(feed,factory,'kk',config=config(),clock=lambda:T))
    assert first['requests_this_run']==101 # full 100 + repair head
    feed.calls.clear()
    second=asyncio.run(ingest_provider(feed,factory,'kk',config=config(),clock=lambda:T+timedelta(days=1)))
    assert second['requests_this_run']==1 and feed.calls==[1]
    assert 'requests=101' in caplog.text and 'requests=1' in caplog.text
    monkeypatch.setattr('app.catalog_sync.primary_snapshot',lambda *a:(_ for _ in ()).throw(AssertionError('legacy scan')))
    monkeypatch.setattr(settings,'tmdb_key','')
    service=UnifiedCatalog(feed,Feed([[card('nc')]]),CatalogStore(factory))
    asyncio.run(sync_once(service))


@pytest.mark.parametrize('provider',['kk','nc'])
def test_real_adapter_feed_contract_uses_only_known_params(database,provider):
    factory=sessionmaker(database);seen=[]
    def handle(request):
        seen.append(request)
        if provider=='kk':
            assert request.url.path=='/v1/api/danh-sach'
            assert dict(request.url.params)=={'page':'1','limit':'24','sort_field':'modified.time','sort_type':'desc'}
            return httpx.Response(200,json={'data':{'items':[{'slug':'a','name':'A','modified':{'time':'2025-01-01T00:00:00Z'}}],
                'params':{'pagination':{'currentPage':1,'totalPages':1,'totalItems':1,'totalItemsPerPage':24}}}})
        assert request.url.path=='/api/films/phim-moi-cap-nhat' and dict(request.url.params)=={'page':'1'}
        return httpx.Response(200,json={'paginate':{'current_page':1,'total_page':1,'total_items':1,'items_per_page':10},
            'items':[{'slug':'a','name':'A','year':'2025','modified':'2025-01-01T00:00:00Z'}]})
    async def run():
        client=(KKPhimClient if provider=='kk' else NguonCClient)('https://api.test',httpx.MockTransport(handle))
        job=await ingest_provider(client,factory,provider,config=config(),clock=lambda:T)
        assert job['backfill_done'] and len(seen)==2
        await client.close()
    asyncio.run(run())


def test_rate_jitter_and_single_nc_request_slot(monkeypatch):
    from app import kkphim
    clock=[0.0];waits=[]
    async def sleep(delay):waits.append(delay);clock[0]+=delay
    monkeypatch.setattr(kkphim,'time',SimpleNamespace(monotonic=lambda:clock[0]))
    monkeypatch.setattr(kkphim.asyncio,'sleep',sleep)
    monkeypatch.setattr(kkphim.random,'uniform',lambda a,b:1.3)
    async def run():
        client=NguonCClient('https://api.test',httpx.MockTransport(lambda r:httpx.Response(200,json={})))
        client.rate_interval=2
        assert client.requests._value==1
        await client.get('/one');await client.get('/two')
        assert waits==[0,2.6]
        assert client.request_count==2
        await client.close()
    asyncio.run(run())


def test_activation_preserves_saved_library_and_public_id(members):
    first,_,factory=members
    detail=first.get('/api/movies/saved').json()
    first.put('/api/favorites/saved')
    first.post('/api/progress/saved',json={'server':detail['episodes'][0]['id'],'episode_slug':'tap-1','position':42,'duration':200,'event_version':9})
    before=first.get('/api/library/saved').json()
    store=CatalogStore(factory)
    store.publish([entry(card('saved',tmdb_id='5'),'kk','old')],{'total':1,'added':0,'complete':True},'old')
    seed_legacy(factory)
    with factory() as db,db.begin():
        row=db.get(SourceItem,('kk','saved'))
        row.tmdb_status='matched';row.tmdb_ref_type='movie';row.tmdb_ref_id='5';row.tmdb_ref_season=-1
        db.add(TmdbItem(media_type='movie',tmdb_id='5',season=-1,payload={'name':'TMDB title','tmdb_type':'movie','tmdb_id':'5'}))
    assert publish(factory)['waitingForActivation']
    assert store.state()['generation']=='old'
    publish(factory,activate=True)
    assert store.state()['generation']!='old'
    assert store.lookup('saved')['source_slug']=='saved'
    assert first.get('/api/library/saved').json()==before


def test_migration_roundtrip_preserves_users_and_catalog(members,database):
    from alembic import command
    from alembic.config import Config
    from pathlib import Path
    from app.db import Account,Favorite,WatchProgress
    first,_,factory=members
    first.put('/api/favorites/saved')
    with factory() as db:
        users=[(x.id,x.password_hash) for x in db.scalars(select(Account))]
        favorites=[(x.profile_id,x.movie_id) for x in db.scalars(select(Favorite))]
    config_file=Config(str(Path(__file__).parents[1]/'alembic.ini'))
    command.downgrade(config_file,'0006')
    assert 'source_items' not in inspect(database).get_table_names()
    command.upgrade(config_file,'head')
    with factory() as db:
        assert users==[(x.id,x.password_hash) for x in db.scalars(select(Account))]
        assert favorites==[(x.profile_id,x.movie_id) for x in db.scalars(select(Favorite))]
    if database.dialect.name=='postgresql':
        with database.connect() as connection:
            rls=connection.scalar(text("SELECT relrowsecurity FROM pg_class WHERE oid='source_items'::regclass"))
            assert rls is True


def test_migration_is_additive_and_indexed(database):
    tables=inspect(database)
    assert {'source_items','source_titles','tmdb_items','accounts','favorites'} <= set(tables.get_table_names())
    assert 'ix_source_tmdb' in {x['name'] for x in tables.get_indexes('source_items')}
