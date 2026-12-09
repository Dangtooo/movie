import asyncio
from copy import deepcopy
from unittest.mock import AsyncMock

import httpx
import pytest
from fastapi import HTTPException
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import sessionmaker

from app.catalog import CatalogStore, UnifiedCatalog
from app.catalog_sync import build, entry, public_id
from app.identity import MovieMatcher
from app.kkphim import KKPhimClient
from app.nguonc import normalize_list as nc_list, detail as nc_detail
from app.schemas import MovieCard, MovieDetail, MovieList, Pagination, Server, Episode


@pytest.fixture
def nc_payload():
    return {"status":"success", "movie": {
        "name":"Phim riêng", "original_name":"Only Here", "slug":"phim-rieng", "year":"2024",
        "description":"<p>Nội dung thật</p><script>bad()</script>", "total_episodes":1,
        "language":"Vietsub", "time":"95 phút", "quality":"HD", "casts":"A, B", "director":None,
        "tmdb":{"id":300,"type":"movie","season":None}, "imdb":{"id":"tt300"},
        "thumb_url":"https://image.test/wide.jpg", "poster_url":"https://image.test/poster.jpg",
        "modified":"2024-10-01T00:00:00Z", "category": {
            "1":{"group":{"name":"Định dạng"},"list":[{"name":"Phim lẻ"}]},
            "2":{"group":{"name":"Thể loại"},"list":[{"name":"Hành Động"},{"name":"Lãng Mạn"}]},
            "4":{"group":{"name":"Quốc gia"},"list":[{"name":"Mỹ"}]}},
        "episodes":[{"server_name":"Vietsub #1","items":[
            {"name":"Full","slug":"full","embed":"https://embed.test/full","m3u8":"https://video.test/full.m3u8"},
            {"name":"Unsafe","slug":"unsafe","embed":"javascript:bad()"}]}]}}


def test_secondary_adapter_keeps_real_metadata_ids_and_episode_sources(nc_payload):
    movie=nc_detail(nc_payload)
    assert movie.name=="Phim riêng" and movie.type=="single" and movie.year==2024
    assert movie.rating is None and movie.imdb_id=="tt300" and movie.tmdb_id=="300"
    assert movie.thumb_url==nc_payload["movie"]["poster_url"]
    assert movie.poster_url==nc_payload["movie"]["thumb_url"]
    assert movie.content=="Nội dung thật" and movie.actor==["A","B"] and movie.director==[]
    assert movie.episodes[0].server_data[0].link_m3u8=="https://video.test/full.m3u8"
    assert movie.episodes[0].server_data[1].link_embed==""
    assert [tag.slug for tag in movie.category]==["hanh-dong","tinh-cam"]
    assert movie.country[0].slug=="au-my"
    assert nc_detail(nc_payload).episodes[0].id==movie.episodes[0].id
    result=nc_list({"paginate":{"current_page":2,"total_items":25,"total_page":3,"items_per_page":10},"items":[nc_payload["movie"]]})
    assert result.pagination.currentPage==2 and result.pagination.totalPages==3
    assert result.items[0].rating is None


@pytest.mark.parametrize("changes,match",[
    ({"slug":"another-title","name":"Khác tên"},True),
    ({"tmdb_season":2},False),
    ({"tmdb_season":0},False),
    ({"tmdb_id":"999"},False),
    ({"tmdb_type":"movie","type":"single","tmdb_season":None},False),
])
def test_identity_requires_correct_series_season_and_kind(changes,match):
    original=MovieCard(slug="series",name="Một bộ phim",origin_name="The Series",year=2024,
                       tmdb_type="tv",tmdb_id="100",tmdb_season=1,type="series")
    matcher=MovieMatcher();matcher.add(original)
    assert bool(matcher.find(original.model_copy(update=changes))) is match


def test_movie_sequel_title_is_not_mistaken_for_a_tv_season():
    original=MovieCard(slug='sequel',name='Tên phim (Phần 2)',year=2024,type='single',tmdb_type='movie',tmdb_id='999',tmdb_season=1)
    matcher=MovieMatcher();matcher.add(original)
    alternate=original.model_copy(update={'name':'Movie Chapter Two','slug':'another-name','tmdb_season':None})
    assert matcher.find(alternate)==original


def test_identity_uses_names_and_year_but_does_not_merge_remakes():
    matcher=MovieMatcher()
    movie=MovieCard(slug="a",name="Tình yêu",origin_name="Love",year=2020,type="single")
    matcher.add(movie)
    assert matcher.find(MovieCard(slug="b",name="Tinh Yeu",year=2020,type="single"))==movie
    assert matcher.find(MovieCard(slug="b",name="Tình yêu",year=2024,type="single")) is None
    assert matcher.find(MovieCard(slug="b",name="Tình yêu",type="single")) is None


class FakeProvider:
    def __init__(self,movies,details=None):
        self.movies=movies
        self.details=details or {}
        self.calls=[]
    async def catalog(self,kind):
        return [{"name":"Hành Động","slug":"hanh-dong"}] if kind=="the-loai" else [{"name":"Âu Mỹ","slug":"au-my"}]
    async def listing(self,**kwargs):
        return MovieList(items=self.movies,pagination=Pagination(currentPage=1,totalPages=1,totalItems=len(self.movies),totalItemsPerPage=24))
    async def detail(self,slug):
        self.calls.append(slug)
        if slug not in self.details:raise HTTPException(404,"missing")
        return deepcopy(self.details[slug])


def make_service(factory,nc_payload):
    first=MovieCard(slug="co-mat",name="Có mặt",year=2024,tmdb_id="100",tmdb_type="movie",type="single")
    series=MovieCard(slug="series-1",name="Series (Phần 1)",year=2023,tmdb_id="200",tmdb_type="tv",tmdb_season=1,type="series")
    unique=nc_detail(nc_payload)
    next_season=unique.model_copy(update={"slug":"series-2","name":"Series (Phần 2)","type":"series","tmdb_id":"200","tmdb_type":"tv","tmdb_season":2})
    duplicate=first.model_copy(update={"slug":"different-slug","name":"Different display title"})
    alias=unique.model_copy(update={"slug":"another-translation"})
    primary=FakeProvider([first,series],{first.slug:MovieDetail(**first.model_dump()),series.slug:MovieDetail(**series.model_dump())})
    secondary=FakeProvider([duplicate,unique,next_season,alias],{m.slug:m for m in [unique,next_season,alias]})
    return UnifiedCatalog(primary,secondary,CatalogStore(factory))


def test_merge_filters_counts_priority_and_stable_provider_routing(database,nc_payload):
    async def run():
        service=make_service(sessionmaker(database,expire_on_commit=False),nc_payload)
        stats=await build(service.primary,service.secondary,service.store,service.sync_status)
        assert stats["total"]==4 and stats["added"]==2 and stats["duplicates"]==2
        assert "different-slug" not in service.secondary.calls
        listing=await service.listing(limit=2)
        assert listing.pagination.totalPages==2 and listing.pagination.totalItems==4
        movies=(await service.listing(limit=64)).items
        assert len({m.slug for m in movies})==4
        assert len([m for m in movies if m.tmdb_id=="100"])==1
        assert len([m for m in movies if m.tmdb_id=="200"])==2
        slug=public_id(service.secondary.movies[1])
        detail=await service.detail(slug)
        assert detail.slug==slug and detail.episodes[0].server_data[0].link_m3u8
        assert service.secondary.calls[-1]=="phim-rieng"
        filtered=await service.listing(keyword="PHIM RIENG",category="hanh-dong",country="au-my",year=2024)
        assert filtered.pagination.totalItems==1 and filtered.items[0].slug==slug
        assert (await service.listing(type="phim-bo")).pagination.totalItems==2
        assert (await service.artwork(slug)).backdrops==[]
        # Publishing a broken generation must not change the active catalog.
        duplicate=entry(service.primary.movies[0],"kk","broken")
        with pytest.raises(IntegrityError):service.store.publish([duplicate,duplicate],{"total":1},"broken")
        assert (await service.listing()).pagination.totalItems==4
    asyncio.run(run())


def test_secondary_favorites_progress_and_guest_isolation(members,nc_payload):
    first,second,factory=members
    service=make_service(factory,nc_payload)
    asyncio.run(build(service.primary,service.secondary,service.store,service.sync_status))
    first.app.state.kk=service.primary;first.app.state.catalog=service
    slug=public_id(service.secondary.movies[1])
    response=first.get('/api/movies/'+slug);assert response.status_code==200
    movie=response.json();server=movie['episodes'][0]
    assert first.put('/api/favorites/'+slug).status_code==200
    assert first.get('/api/favorites').json()['items'][0]['slug']==slug
    assert second.get('/api/favorites').json()['items']==[]
    body={'server':server['id'],'episode_slug':'full','position':12,'duration':100,'event_version':1}
    assert first.post('/api/progress/'+slug,json=body).json()['saved'] is True
    assert first.get('/api/library/'+slug).json()['progress'][0]['position']==12
    assert second.get('/api/library/'+slug).json()['progress']==[]


def test_unready_catalog_keeps_existing_browsing_working(database,nc_payload):
    async def run():
        service=make_service(sessionmaker(database,expire_on_commit=False),nc_payload)
        assert (await service.listing()).pagination.totalItems==2
        assert (await service.status())['ready'] is False
    asyncio.run(run())


def test_failed_source_scan_preserves_published_snapshot(database,nc_payload,monkeypatch):
    async def run():
        service=make_service(sessionmaker(database,expire_on_commit=False),nc_payload)
        await build(service.primary,service.secondary,service.store,service.sync_status)
        generation=service.store.state()['generation']
        service.secondary.listing=AsyncMock(side_effect=HTTPException(503,'unavailable'))
        monkeypatch.setattr('app.catalog_sync.asyncio.sleep',AsyncMock())
        with pytest.raises(HTTPException):await build(service.primary,service.secondary,service.store,service.sync_status)
        assert service.store.state()['generation']
        assert (await service.listing()).pagination.totalItems==4
        assert service.store.checkpoint()['done'] is False
    asyncio.run(run())


def test_missing_primary_detail_can_fall_back_but_a_temporary_outage_cannot(database,nc_payload):
    async def run():
        service=make_service(sessionmaker(database,expire_on_commit=False),nc_payload)
        detail=await service.detail('phim-rieng')
        assert detail.slug=='phim-rieng' and detail.name=='Phim riêng'
        service.primary.detail=AsyncMock(side_effect=HTTPException(503,'temporary'))
        service.secondary.calls.clear()
        with pytest.raises(HTTPException) as error:await service.detail('phim-rieng')
        assert error.value.status_code==503 and service.secondary.calls==[]
    asyncio.run(run())


def test_background_retry_honors_rate_limit_delay(monkeypatch):
    from app.catalog_sync import retry_request
    async def run():
        pause=AsyncMock();monkeypatch.setattr('app.catalog_sync.asyncio.sleep',pause)
        callback=AsyncMock(side_effect=[HTTPException(503,'limit',headers={'Retry-After':'12'}),'ok'])
        assert await retry_request(callback)=='ok'
        pause.assert_awaited_once_with(12)
        assert callback.await_count==2
    asyncio.run(run())


def test_rate_limit_does_not_busy_retry_and_passes_retry_after():
    async def run():
        client=KKPhimClient('https://api.test',httpx.MockTransport(lambda request:httpx.Response(429,headers={'Retry-After':'45'})))
        with pytest.raises(HTTPException) as error:await client.listing()
        assert error.value.status_code==503 and error.value.headers['Retry-After']=='45'
        await client.close()
    asyncio.run(run())


class PagedProvider(FakeProvider):
    def __init__(self,movies,details=None,fail_page=None):
        super().__init__(movies,details)
        self.fail_page=fail_page
        self.page_calls=[]
    async def listing(self,page=1,**kwargs):
        self.page_calls.append(page)
        if page==self.fail_page:raise HTTPException(503,'temporary page failure')
        return MovieList(items=self.movies[page-1:page],pagination=Pagination(currentPage=page,totalPages=len(self.movies),totalItems=len(self.movies),totalItemsPerPage=1))


def test_failed_secondary_page_keeps_verified_additions_and_resumes_only_failed_work(database,nc_payload,monkeypatch):
    from app.catalog_sync import IncompleteImport
    async def run():
        monkeypatch.setattr('app.catalog_sync.asyncio.sleep',AsyncMock())
        factory=sessionmaker(database,expire_on_commit=False)
        base=MovieCard(slug='base',name='Base',year=2024,type='single',tmdb_type='movie',tmdb_id='1')
        sample=nc_detail(nc_payload)
        movies=[sample.model_copy(update={'slug':'new-'+str(i),'name':'Added '+str(i),'tmdb_id':str(300+i),'imdb_id':''}) for i in range(3)]
        primary=PagedProvider([base])
        secondary=PagedProvider(movies,{m.slug:m for m in movies},fail_page=2)
        service=UnifiedCatalog(primary,secondary,CatalogStore(factory))
        with pytest.raises(IncompleteImport):await build(primary,secondary,service.store,service.sync_status)
        partial=service.store.state()
        assert partial['stats']['added']==2 and partial['stats']['total']==3
        assert service.store.checkpoint()['pending_pages']==[2]
        assert service.store.checkpoint()['nc_next']==4
        assert (await service.listing(keyword='Added')).pagination.totalItems==2
        # New service instance simulates restarting the backend, using the same durable DB.
        primary.page_calls.clear();secondary.page_calls.clear();secondary.calls.clear();secondary.fail_page=None
        restarted=UnifiedCatalog(primary,secondary,CatalogStore(factory))
        result=await build(primary,secondary,restarted.store,restarted.sync_status)
        assert result['added']==3 and result['total']==4 and result['complete'] is True
        assert primary.page_calls==[]
        assert secondary.page_calls==[2]
        assert secondary.calls==['new-1']
        assert restarted.store.checkpoint()['done'] is True
        assert (await restarted.status())['addedMovies']==3
    asyncio.run(run())


def test_primary_pages_are_committed_individually_and_resumed_after_failure(database,nc_payload,monkeypatch):
    from app.catalog_sync import IncompleteImport
    async def run():
        monkeypatch.setattr('app.catalog_sync.asyncio.sleep',AsyncMock())
        factory=sessionmaker(database,expire_on_commit=False)
        movies=[MovieCard(slug='base-'+str(i),name='Base '+str(i),year=2024,type='single',tmdb_type='movie',tmdb_id=str(i+1)) for i in range(3)]
        primary=PagedProvider(movies,fail_page=2)
        secondary=PagedProvider([movies[0].model_copy(update={'slug':'alias'})])
        service=UnifiedCatalog(primary,secondary,CatalogStore(factory))
        with pytest.raises(IncompleteImport):await build(primary,secondary,service.store,service.sync_status)
        job=service.store.checkpoint()
        assert set(service.store.cached_pages(job['generation'],'kk'))=={1,3}
        assert service.store.state() is None
        primary.fail_page=None;primary.page_calls.clear()
        result=await build(primary,secondary,service.store,service.sync_status)
        assert primary.page_calls==[2]
        assert result['total']==3 and result['added']==0
    asyncio.run(run())


def test_restart_between_baseline_publish_and_phase_checkpoint_is_safe(database,nc_payload,monkeypatch):
    async def run():
        monkeypatch.setattr('app.catalog_sync.asyncio.sleep',AsyncMock())
        service=make_service(sessionmaker(database,expire_on_commit=False),nc_payload)
        await build(service.primary,service.secondary,service.store,service.sync_status)
        job=service.store.checkpoint();generation=job.pop('generation')
        job.update(phase='primary',done=False,nc_next=1)
        service.store.save_job(generation,job)
        result=await build(service.primary,service.secondary,service.store,service.sync_status)
        assert result['total']==4
        assert service.store.state()['generation']==generation
    asyncio.run(run())
