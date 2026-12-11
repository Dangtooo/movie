import asyncio
from datetime import datetime,timezone
from sqlalchemy.orm import sessionmaker
from app.schemas import MovieCard,MovieList,Pagination
from app.catalog import CatalogStore
from app.recommendations import build_home,read_home,save_home,matches_pick


def movie(slug,name,year,**extra):
    return MovieCard(slug=slug,name=name,year=year,poster_url="https://image.test/p.jpg",thumb_url="https://image.test/b.jpg",
                     type=extra.pop("type","single"),episode_current=extra.pop("episode_current","Full"),**extra)


def test_home_selects_recent_release_years_and_recognized_titles_not_metadata_update_order():
    async def run():
        new=movie("new","Phim ra mắt",2026)
        old=movie("old","Phim cũ vừa cập nhật",2001,modified_at="2099-01-01")
        famous=movie("mua-do","Mưa Đỏ",2025,origin_name="Red Rain")
        winter=movie("mua-dong","Mùa đông xa lạ",2026) # 'mua do' must NOT match 'mua dong'
        trailer=movie("trailer","Chỉ có trailer",2026,episode_current="Trailer")
        future=movie("future","Phim tương lai",2027)
        micro=movie("micro","Short drama",2026,type="series",time="2 phút/tập")
        class Source:
            async def listing(self,**params):
                values=[famous,winter] if params.get("keyword") else [old,trailer,new,future,micro]
                return MovieList(items=values,pagination=Pagination())
        data=await build_home(Source(),year=2026)
        assert data["ready"] and data["hero"][0]["slug"]=="mua-do"
        assert [m["slug"] for m in data["featured"]]==["mua-do"]
        assert all(m["year"]>=2025 for m in data["recent"])
        assert all(m["slug"] not in {"old","trailer","future","micro"} for m in data["hero"]+data["recent"])
        assert data["selection"]=="editorial"
        assert all("rank" not in m and "rating" not in m for m in data["featured"])
        assert all("episodes" not in m for m in data["hero"])
    asyncio.run(run())


def test_curated_search_does_not_confuse_reality_spinoffs_or_lego_with_original_series():
    assert matches_pick(movie("original","Trò chơi con mực (Phần 3)",2025,tmdb_id="93405",tmdb_type="tv"),"Squid Game",("squid game","tro choi con muc"))
    assert not matches_pick(movie("reality","Thử thách trò chơi con mực",2025,tmdb_id="139365",tmdb_type="tv"),"Squid Game",("tro choi con muc",))
    assert not matches_pick(movie("lego","LEGO One Piece",2026,tmdb_id="999",tmdb_type="tv"),"One Piece",("one piece",))
    assert not matches_pick(movie("old","HiGH&LOW: Cơn Mưa Đỏ",2016),"Mưa đỏ",("mua do","red rain"))
    assert matches_pick(movie("missing-id","One Piece (Season 2)",2026),"One Piece",("one piece",))


def test_bad_refresh_does_not_erase_a_working_home_snapshot(database):
    store=CatalogStore(sessionmaker(database))
    assert read_home(store)["ready"] is False
    payload={"ready":True,"hero":[{"slug":"good","name":"Good"}],"selection":"editorial"}
    assert save_home(store,payload)
    assert not save_home(store,{"ready":False,"hero":[]})
    assert read_home(store)==payload


def test_home_api_is_authenticated_and_works_without_a_published_snapshot(clients):
    first,_,factory=clients
    assert first.get("/api/recommendations").status_code==401
    assert first.post("/api/auth/register",json={"email":"home@example.com","name":"Viewer Home","password":"Test-home-2026!"}).status_code==201
    assert first.get("/api/recommendations").json()["ready"] is False
