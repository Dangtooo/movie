import asyncio
from datetime import timedelta
from unittest.mock import AsyncMock
from sqlalchemy import select
from app.db import CatalogCache, CatalogEntry, CatalogState, now
from app.catalog_sync import entry, public_id
from app.kkphim import normalize_detail, UpstreamError
from app.movie_info import NAMESPACE
from app.schemas import MovieCard,MovieArtwork,Backdrop
from scripts.enrich_info import enrich


def test_db_only_info_and_resumable_enrichment(members,detail_payload):
    client,_,factory=members
    with factory.begin() as db:
        db.add(CatalogState(key='active',generation='gen',stats={}))
        db.add(CatalogState(key='home',generation='home',stats={'ready':True,'hero':[{'slug':'phim-thu'}]}))
        for slug in ['phim-thu','other','hidden']:
            db.add(CatalogEntry(**entry(MovieCard(slug=slug,name=slug),'kk','gen',slug!='hidden')))
        nc=MovieCard(slug='nc-original',name='Phim riêng')
        db.add(CatalogEntry(**entry(nc,'nc','gen')))
    assert client.get('/api/movies/not-found/info').status_code==404
    assert client.get('/api/movies/phim-thu/info').json()['infoReady'] is False
    assert client.get('/api/movies/'+public_id(nc)+'/info').json()['sourceSlug']=='nc-original'
    class Source:
        artwork=AsyncMock(return_value=MovieArtwork(backdrops=[Backdrop(url='https://img.test/a',srcset='https://img.test/a 1600w',width=1600,height=900)]))
        async def detail(self,slug):
            return normalize_detail(detail_payload).model_copy(update={'slug':slug,'actor':['Cast']})
    source=Source()
    def run(n):return asyncio.run(enrich(factory,'kk',source,n,100000))
    assert run(1)==(1,'limit')
    info=client.get('/api/movies/phim-thu/info').json()
    assert info['content']=='Chào bạn' and info['actor']==['Cast'] and info['infoReady']
    assert 'episodes' not in info and 'backdrops' not in info
    assert client.get('/api/recommendations').json()['hero'][0]['backdrops'][0]['width']==1600
    assert run(5)==(1,'caught-up')
    assert run(5)==(0,'caught-up')
    with factory.begin() as db:
        cache=db.get(CatalogCache,(NAMESPACE,'kk','phim-thu'))
        assert 'episodes' not in cache.payload and 'cdn.test' not in str(cache.payload)
        cache.updated_at=now()-timedelta(days=1)
        db.get(CatalogEntry,('gen','kk','phim-thu')).modified_at=now()
    assert run(5)==(1,'caught-up')


def test_rate_limited_enrichment_stops_without_overwriting(members):
    _,_,factory=members
    with factory.begin() as db:
        db.add(CatalogState(key='active',generation='gen',stats={}))
        db.add(CatalogEntry(**entry(MovieCard(slug='test',name='Test'),'kk','gen')))
    class Source:
        detail=AsyncMock(side_effect=UpstreamError('Chờ',429,{'Retry-After':'30'}))
    source=Source()
    assert asyncio.run(enrich(factory,'kk',source,10,100000))==(0,'upstream-429')
    assert asyncio.run(enrich(factory,'kk',source,10,100000))==(0,'cooldown')
    assert source.detail.await_count==1
    with factory() as db:assert not db.scalar(select(CatalogCache))
