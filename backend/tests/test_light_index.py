import asyncio
from unittest.mock import AsyncMock
from sqlalchemy.orm import sessionmaker
from fastapi import HTTPException
import pytest
from app.catalog import CatalogStore,UnifiedCatalog
from app.catalog_index import build_index,index_checkpoint
from app.catalog_sync import public_id,IncompleteImport
from app.schemas import MovieCard,MovieList,Pagination,MovieDetail,Tag


class Provider:
    def __init__(self,pages,failed=None):
        self.pages=pages;self.failed=failed;self.page_calls=[]
        self.detail=AsyncMock(side_effect=AssertionError("The index must not fetch episodes"))
    async def catalog(self,kind):
        return [{"name":"Hành động","slug":"hanh-dong"}] if kind=="the-loai" else [{"name":"Việt Nam","slug":"viet-nam"}]
    async def listing(self,page=1,**kw):
        self.page_calls.append(page)
        if page==self.failed:raise HTTPException(503,"temporarily unavailable")
        return MovieList(items=self.pages[page-1],pagination=Pagination(currentPage=page,
            totalPages=len(self.pages),totalItems=sum(map(len,self.pages)),totalItemsPerPage=10))


def card(slug,tmdb,**kw):
    return MovieCard(slug=slug,name=kw.pop("name",slug),tmdb_id=str(tmdb),tmdb_type="movie",year=2026,type="single",**kw)


def test_union_indexes_all_metadata_without_episode_downloads_and_kk_wins(database):
    async def run():
        primary=Provider([[card("kk",10)]])
        duplicate=card("nc-alias",10,name="Different display title")
        exclusive=card("nc-only",20)
        no_sources=card("nc-no-playback-known",30)
        secondary=Provider([[duplicate,exclusive,no_sources]])
        store=CatalogStore(sessionmaker(database))
        store.save_job("legacy-generation",{"phase":"secondary","done":False,"nc_next":123})
        store.cache_put("legacy-generation","nc","page:123",{"untouched":True})
        stats=await build_index(primary,secondary,store,{})
        assert stats["total"]==3 and stats["added"]==2 and stats["duplicates"]==1
        assert stats["complete"] is True and stats["metadataOnly"] is True
        assert stats["unclassified"]==2 and stats["detailPolicy"]=="on-demand"
        primary.detail.assert_not_called();secondary.detail.assert_not_called()
        rows=store.listing(limit=64).items
        assert {m.slug for m in rows}=={"kk",public_id(exclusive),public_id(no_sources)}
        assert all("episodes" not in row["payload"] for row in store.active_rows())
        assert store.checkpoint()["nc_next"]==123  # old import is not overwritten/reset
        assert store.cache_get("legacy-generation","nc","page:123")=={"untouched":True}
        assert index_checkpoint(store)["done"] is True
        assert store.cached_pages(stats_generation:=store.state()["generation"],"nc")=={}
    asyncio.run(run())


def test_index_resume_retries_only_failed_pages_and_does_not_repeat_primary_scan(database,monkeypatch):
    async def run():
        monkeypatch.setattr("app.catalog_sync.asyncio.sleep",AsyncMock())
        primary=Provider([[card("primary",1)]])
        movies=[card("nc-"+str(i),i+10) for i in range(3)]
        secondary=Provider([[m] for m in movies],failed=2)
        store=CatalogStore(sessionmaker(database))
        with pytest.raises(IncompleteImport):await build_index(primary,secondary,store,{})
        saved=index_checkpoint(store)
        assert saved["nc_next"]==4 and saved["pending_pages"]==[2]
        assert store.listing().pagination.totalItems==3
        generation=store.state()["generation"]
        primary.page_calls.clear();secondary.page_calls.clear();secondary.failed=None
        result=await build_index(primary,secondary,store,{})
        assert result["total"]==4 and result["complete"]
        assert store.state()["generation"]==generation
        assert primary.page_calls==[] and secondary.page_calls==[2]
        secondary.detail.assert_not_called()
    asyncio.run(run())


def test_index_preserves_seasons_and_saved_supplemental_aliases(database):
    async def run():
        first=card("season-1",100).model_copy(update={"tmdb_type":"tv","type":"series","tmdb_season":1})
        second=first.model_copy(update={"slug":"season-2","tmdb_season":2,"name":"Season two"})
        special=first.model_copy(update={"slug":"season-0","tmdb_season":0,"name":"Specials"})
        store=CatalogStore(sessionmaker(database))
        primary=Provider([[first]]);secondary=Provider([[second,special]])
        await build_index(primary,secondary,store,{})
        assert store.listing().pagination.totalItems==3
        aliases=[public_id(second),public_id(special)]
        # A provider temporarily lists only the first season. Retain old aliases and rows.
        secondary.pages=[[first.model_copy(update={"slug":"duplicate"})]]
        await build_index(primary,secondary,store,{})
        assert all(store.lookup(slug)["provider"]=="nc" for slug in aliases)
        assert store.listing().pagination.totalItems==1  # unlisted, but old aliases still resolve
    asyncio.run(run())


def test_renamed_supplemental_slug_replaces_listing_but_keeps_old_public_url(database):
    async def run():
        primary=Provider([[card("primary",1)]])
        original=card("old-source-slug",20,name="Same movie")
        secondary=Provider([[original]])
        store=CatalogStore(sessionmaker(database))
        await build_index(primary,secondary,store,{})
        replacement=original.model_copy(update={"slug":"new-source-slug"})
        secondary.pages=[[replacement]]
        await build_index(primary,secondary,store,{})
        assert store.listing().pagination.totalItems==2
        assert public_id(replacement) in {m.slug for m in store.listing().items}
        assert public_id(original) not in {m.slug for m in store.listing().items}
        assert store.lookup(public_id(original))["source_slug"]=="old-source-slug"
    asyncio.run(run())


def test_failed_primary_index_does_not_replace_a_working_generation(database,monkeypatch):
    async def run():
        monkeypatch.setattr("app.catalog_sync.asyncio.sleep",AsyncMock())
        primary=Provider([[card("primary",1)]]);secondary=Provider([[card("nc",20)]])
        store=CatalogStore(sessionmaker(database))
        await build_index(primary,secondary,store,{})
        generation=store.state()["generation"]
        primary.failed=1
        with pytest.raises(HTTPException):await build_index(primary,secondary,store,{})
        assert store.state()["generation"]==generation
        assert store.listing().pagination.totalItems==2
    asyncio.run(run())


def test_late_detail_enriches_card_filters_without_storing_stream_urls(database):
    async def run():
        movie=card("supplemental",20)
        primary=Provider([[card("primary",1)]]);secondary=Provider([[movie]])
        store=CatalogStore(sessionmaker(database))
        await build_index(primary,secondary,store,{})
        assert store.state()["stats"]["unclassified"]==1
        secondary.detail=AsyncMock(return_value=MovieDetail(**movie.model_copy(update={
            "category":[Tag(name="Hành động",slug="hanh-dong")],"country":[Tag(name="Việt Nam",slug="viet-nam")]}).model_dump()))
        service=UnifiedCatalog(primary,secondary,store)
        result=await service.detail(public_id(movie))
        assert result.slug==public_id(movie)
        assert store.listing(category="hanh-dong").pagination.totalItems==1
        assert store.state()["stats"]["unclassified"]==0
        await service.detail(public_id(movie))
        assert store.state()["stats"]["unclassified"]==0  # idempotent
        assert all("episodes" not in row["payload"] for row in store.active_rows())
        # Next index reuses card genre/type metadata and still never prefetches episodes.
        secondary.detail.reset_mock()
        await build_index(primary,secondary,store,{})
        secondary.detail.assert_not_called()
        assert store.listing(category="hanh-dong").pagination.totalItems==1
        assert store.state()["stats"]["unclassified"]==0
    asyncio.run(run())
