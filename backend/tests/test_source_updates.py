import asyncio
import httpx
import pytest
from fastapi import HTTPException
from app.kkphim import KKPhimClient


def test_sort_uses_v1_and_only_supported_parameters():
    seen = []
    def handle(request):
        seen.append(request)
        return httpx.Response(200, json={"items": []})
    async def run():
        client = KKPhimClient("https://api.test", httpx.MockTransport(handle))
        await client.listing(sort_field="year", sort_type="asc")
        assert seen[-1].url.path == "/v1/api/danh-sach"
        assert dict(seen[-1].url.params) == {"page":"1", "limit":"24", "sort_field":"year", "sort_type":"asc"}
        await client.listing(type="phim-bo", country="vn", sort_field="year")
        assert seen[-1].url.path == "/v1/api/danh-sach/phim-bo"
        assert seen[-1].url.params["sort_type"] == "desc"
        await client.close()
    asyncio.run(run())


def test_retry_is_bounded_for_temporary_source_failure():
    calls = []
    def handle(request):
        calls.append(request)
        return httpx.Response(503 if len(calls) == 1 else 200, json={"items": []})
    async def run():
        client = KKPhimClient("https://api.test", httpx.MockTransport(handle))
        assert (await client.listing()).items == []
        assert len(calls) == 2
        await client.close()
        failed = []
        def unavailable(request):
            failed.append(request)
            return httpx.Response(503)
        client = KKPhimClient("https://api.test", httpx.MockTransport(unavailable))
        with pytest.raises(HTTPException) as exc:
            await client.listing()
        assert exc.value.status_code == 503 and len(failed) == 2
        await client.close()
    asyncio.run(run())


def test_invalid_sort_rejected(members):
    a, _, _ = members
    assert a.get("/api/movies?sort_field=unsupported").status_code == 422
    assert a.get("/api/movies?sort_type=random").status_code == 422
    assert a.get("/api/movies?limit=0").status_code == 422
    assert a.get("/api/movies?limit=65").status_code == 422
    assert a.get("/api/movies/INVALID!").status_code == 422
