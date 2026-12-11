import asyncio
from copy import deepcopy
import httpx
import pytest
from fastapi import HTTPException
from app.kkphim import KKPhimClient
from app.nguonc import NguonCClient,detail


def test_watch_refresh_bypasses_cached_episode_urls(detail_payload):
    async def run():
        calls=[]
        def upstream(request):
            calls.append(request)
            payload=deepcopy(detail_payload)
            payload["episodes"][0]["server_data"][0]["link_m3u8"]="https://cdn.test/token-"+str(len(calls))+".m3u8"
            return httpx.Response(200,json=payload)
        client=KKPhimClient("https://source.test",httpx.MockTransport(upstream))
        first=await client.detail("phim-thu")
        assert (await client.detail("phim-thu")).episodes[0].server_data[0].link_m3u8==first.episodes[0].server_data[0].link_m3u8
        refreshed=await client.detail("phim-thu",refresh=True)
        assert len(calls)==2
        assert refreshed.episodes[0].server_data[0].link_m3u8!=first.episodes[0].server_data[0].link_m3u8
        assert refreshed.episodes[0].id==first.episodes[0].id
        await client.close()
    asyncio.run(run())


def test_secondary_supports_server_data_and_https_protocol_relative_links():
    payload={"movie":{"slug":"film","name":"Film","year":"2026","tmdb":{"type":"movie","id":1},
        "episodes":{"server_name":"Vietsub","server_data":[
            {"slug":1,"name":1,"link_m3u8":"//video.test/1.m3u8","link_embed":"//embed.test/1"},None]}}}
    movie=detail(payload)
    assert movie.type=="single"
    assert movie.episodes[0].server_data[0].slug=="1"
    assert movie.episodes[0].server_data[0].link_m3u8=="https://video.test/1.m3u8"
    assert movie.episodes[0].server_data[0].link_embed=="https://embed.test/1"
    assert len(movie.episodes[0].server_data)==1


def test_upstream_block_is_not_treated_as_wrong_login_or_bypassed():
    async def run():
        client=NguonCClient("https://source.test",httpx.MockTransport(lambda r:httpx.Response(403)))
        with pytest.raises(HTTPException) as error:await client.detail("film")
        assert error.value.status_code==503 and "chặn" in error.value.detail
        await client.close()
    asyncio.run(run())
