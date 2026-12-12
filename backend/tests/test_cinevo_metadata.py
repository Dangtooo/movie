import asyncio
import pytest
from fastapi import HTTPException
from app.kkphim import normalize_detail
from app.discovery import discover


def test_metadata_comes_from_source_and_missing_ratings_stay_missing(detail_payload):
    movie=normalize_detail(detail_payload)
    assert movie.rating is None and movie.age_rating == "" and movie.trailer_url == ""
    detail_payload["movie"].update(tmdb={"id":"123","type":"movie","vote_average":7.5}, trailer_url="https://www.youtube.com/watch?v=5OxvtkU9Z08", time="100 phút")
    movie=normalize_detail(detail_payload)
    assert movie.rating == 7.5 and movie.rating_source == "TMDB" and movie.tmdb_id == "123"
    assert movie.time == "100 phút" and movie.age_rating == ""
    detail_payload["movie"].update(time="phút/tập", actor=["Đang cập nhật", "Diễn viên thật"], director=None)
    movie=normalize_detail(detail_payload)
    assert movie.time == "" and movie.actor == ["Diễn viên thật"] and movie.director == []


def test_discovery_read_token_is_only_sent_to_tmdb(detail_payload):
    token='eyJfixture.payload.signature'
    calls=[]
    class Source:
        async def get(self,path,params=None,**kwargs):
            calls.append((path,params,kwargs))
            if path.startswith('https://api.themoviedb.org/'):
                assert 'api_key' not in params
                assert kwargs['headers']['Authorization']=='Bearer '+token
                return {'results':[{'id':1,'media_type':'movie'}]}
            assert 'headers' not in kwargs
            return detail_payload
    asyncio.run(discover(Source(),token))
    assert len(calls)==6


def test_optional_discovery_never_fabricates_a_ranking(detail_payload):
    class FakeSource:
        def __init__(self): self.calls=[]
        async def get(self,path,params=None,**kw):
            self.calls.append(path)
            if path.startswith("https:"):
                return {"results":[{"id":1,"media_type":"movie"},{"id":2,"media_type":"movie"}]}
            if path.endswith("/2"): raise HTTPException(404,"missing")
            return detail_payload
    async def run():
        client=FakeSource()
        result=await discover(client,"")
        assert result["configured"] is False and result["trending"] == [] and client.calls == []
        result=await discover(client,"test-key")
        assert len(result["trending"]) == 1 and result["trending"][0]["rank"] == 1
        assert result["trending"][0]["slug"] == "phim-thu"
    asyncio.run(run())
