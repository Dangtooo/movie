"""Current default: parallel provider staging -> offline dedup -> provider metadata."""
import asyncio
from datetime import datetime,timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker
from app.db import SourceItem,TmdbItem,CatalogState
from app.schemas import MovieCard,MovieDetail,MovieList,Pagination
from app.catalog import CatalogStore,UnifiedCatalog
from app.catalog_sync import entry,public_id
from app.catalog_pipeline import cycle
from app.ingest import stage_card
from app.dedup import deduplicate
from app.source_publish import publish
from app.config import settings


def card(slug,name=None,**extra):
    return MovieCard(slug=slug,name=name or slug,year=2026,type='single',tmdb_type='movie',
        modified_at='2026-01-01T00:00:00Z',poster_url='https://provider.test/'+slug+'.jpg',**extra)


def test_default_cycle_starts_both_providers_before_either_finishes_and_never_uses_tmdb(database,monkeypatch):
    factory=sessionmaker(database)
    monkeypatch.setattr(settings,'tmdb_key','configured-but-must-not-be-used')
    from app.tmdb_catalog import TmdbClient
    monkeypatch.setattr(TmdbClient,'get',AsyncMock(side_effect=AssertionError('TMDB network forbidden')))
    async def run():
        started=set();both=asyncio.Event()
        class Feed:
            def __init__(self,provider,items):self.provider=provider;self.items=items
            async def listing(self,page=1,**kwargs):
                started.add(self.provider)
                if len(started)==2:both.set()
                await asyncio.wait_for(both.wait(),2)
                return MovieList(items=self.items,pagination=Pagination(currentPage=1,totalPages=1,totalItems=len(self.items)))
        kk=card('kk',tmdb_id='1')
        nc=card('nc',tmdb_id='1');unique=card('unique') # no TMDB ID, still included
        service=UnifiedCatalog(Feed('kk',[kk]),Feed('nc',[nc,unique]),CatalogStore(factory))
        result=await cycle(service)
        assert started=={'kk','nc'}
        assert result['catalogMode']=='sources' and result['total']==2 and result['added']==1
        assert {m.slug for m in service.store.listing().items}=={'kk',public_id(unique)}
        assert service.store.listing().items[0].poster_url.startswith('https://provider.test/')
        assert (await service.status())['tmdb']=={'enabled':False}
        TmdbClient.get.assert_not_called()
    asyncio.run(run())


def test_provider_publication_ignores_cached_tmdb_and_keeps_ids_and_generation(database):
    factory=sessionmaker(database);store=CatalogStore(factory)
    movie=card('kk',name='Provider title',tmdb_id='5')
    with factory() as db,db.begin():
        stage_card(db,'kk',movie,datetime.now(timezone.utc))
        db.add(TmdbItem(media_type='movie',tmdb_id='5',season=-1,payload={
            'name':'Wrong cached TMDB title','poster_url':'https://tmdb.test/image.jpg'}))
    stale=entry(movie,'kk','old');stale['payload'].update(name='Cached TMDB title',_tmdb_canonical=True)
    store.publish([stale],{'total':1,'added':0,'catalogMode':'tmdb'},'old')
    result=publish(factory)
    assert result['total']==1 and result['catalogMode']=='sources'
    first=store.listing().items[0]
    assert first.name=='Provider title' and first.poster_url==movie.poster_url and first.slug=='kk'
    generation=store.state()['generation']
    assert publish(factory)['total']==1 and store.state()['generation']==generation
    provider=SimpleNamespace(detail=AsyncMock(return_value=MovieDetail(**movie.model_dump(),content='Provider description')))
    detail=asyncio.run(UnifiedCatalog(provider,provider,store).detail('kk'))
    assert detail.name=='Provider title' and detail.content=='Provider description'
    with factory() as db:assert db.get(TmdbItem,('movie','5',-1)) # retained, not read/deleted


def test_nc_self_duplicates_have_stable_representative_and_keep_aliases(database):
    factory=sessionmaker(database)
    a=card('nc-a',tmdb_id='5');b=card('nc-b',tmdb_id='5')
    conflicting=card('different',tmdb_id='5',imdb_id='tt999')
    a=a.model_copy(update={'imdb_id':'tt111'});b=b.model_copy(update={'imdb_id':'tt111'})
    with factory() as db,db.begin():
        for movie in (a,b,conflicting):stage_card(db,'nc',movie,datetime.now(timezone.utc))
    first=deduplicate(factory,all=True);second=deduplicate(factory,all=True)
    assert first==second and first['duplicates']==1
    with factory() as db:
        assert db.get(SourceItem,('nc','nc-a')).status=='included'
        assert db.get(SourceItem,('nc','nc-b')).status=='duplicate'
        assert db.get(SourceItem,('nc','different')).status=='included'
    assert publish(factory)['total']==2
    assert CatalogStore(factory).lookup(public_id(b))['source_slug']=='nc-b'


def test_batch_does_not_merge_conflicting_ids_through_a_hidden_title(database):
    factory=sessionmaker(database)
    with factory.begin() as db:
        for movie in (card('a','Shared',tmdb_id='1'),card('b','Shared'),
                      card('c','Shared',tmdb_id='2'),card('d','Shared',tmdb_id='2')):
            stage_card(db,'nc',movie,datetime.now(timezone.utc))
    assert deduplicate(factory,all=True)['duplicates']==2
    with factory() as db:
        assert set(db.scalars(select(SourceItem.slug).where(SourceItem.status=='included')))=={'a','c'}


def test_source_discovery_api_is_disabled_even_with_configured_key(members,monkeypatch):
    first,_,_=members
    monkeypatch.setattr(settings,'tmdb_key','unused-secret')
    assert first.get('/api/discovery').json()=={'configured':False,'trending':[],'popular':[],'top_rated':[]}
