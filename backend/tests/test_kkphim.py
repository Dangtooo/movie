import asyncio
from copy import deepcopy

import httpx
import pytest
from fastapi import HTTPException

from app.kkphim import normalize_list, normalize_detail, image_url, KKPhimClient


def test_legacy_list():
    result = normalize_list({"items": [{"slug": "a", "name": "A", "poster_url": "a.jpg"}],
        "pathImage": "https://img.test/uploads/movies/",
        "pagination": {"currentPage": 2, "totalItems": 49, "totalItemsPerPage": 24}})
    assert result.pagination.totalPages == 3
    assert result.pagination.currentPage == 2
    assert result.items[0].poster_url == "https://img.test/uploads/movies/a.jpg"


def test_v1_list():
    result = normalize_list({"data": {"APP_DOMAIN_CDN_IMAGE": "https://img.test", "items": [
        {"slug": "a", "name": "A", "poster_url": "https://other.test/a.jpg"}],
        "params": {"pagination": {"currentPage": 1, "totalItems": 40, "totalItemsPerPage": 24, "totalPages": 7}}}})
    assert result.pagination.totalPages == 7
    assert result.items[0].poster_url == "https://other.test/a.jpg"


def test_v1_calculates_pages_and_empty():
    result = normalize_list({"data": {"items": [], "params": {"pagination": {"totalItems": 0, "totalItemsPerPage": 24}}}})
    assert result.items == []
    assert result.pagination.totalPages == 0
    assert normalize_list({"items": []}).pagination.totalPages is None


@pytest.mark.parametrize("value,base,expected", [
    ("a.jpg", "https://img.test", "https://img.test/uploads/movies/a.jpg"),
    ("/uploads/movies/a.jpg", "https://img.test", "https://img.test/uploads/movies/a.jpg"),
    ("upload/vod/a.webp", "https://img.test", "https://img.test/upload/vod/a.webp"),
    ("https://other.test/a.jpg", "https://img.test", "https://other.test/a.jpg"),
    ("//img.test/a.jpg", "https://img.test", "https://img.test/a.jpg"),
    ("javascript:alert(1)", "https://img.test", ""),
    (None, "https://img.test", ""),
])
def test_images(value, base, expected):
    assert image_url(value, base) == expected


def test_missing_episodes_and_metadata(detail_payload):
    detail_payload["episodes"] = []
    result = normalize_detail(detail_payload)
    assert result.episodes == []
    assert result.actor == []
    assert result.episode_total == ""
    assert result.content == "Chào bạn"
    detail_payload["movie"]["poster_url"] = None
    assert normalize_detail(detail_payload).poster_url == ""


def test_two_servers_same_episode_slug(detail_payload):
    result = normalize_detail(detail_payload)
    assert len(result.episodes) == 2
    assert result.episodes[0].id != result.episodes[1].id
    assert result.episodes[0].server_data[0].slug == result.episodes[1].server_data[0].slug == "tap-1"
    assert result.episodes[0].server_data[1].name == "Full"
    detail_payload["episodes"].reverse()
    assert normalize_detail(detail_payload).episodes[1].id == result.episodes[0].id


def test_reject_unsafe_stream(detail_payload):
    detail_payload["episodes"][0]["server_data"][0]["link_m3u8"] = "javascript:alert(1)"
    assert normalize_detail(detail_payload).episodes[0].server_data[0].link_m3u8 == ""


def test_upstream_errors_and_empty():
    async def run():
        for response, expected in [(httpx.Response(404), 404), (httpx.Response(200, json={"status": False}), 404), (httpx.Response(502), 503), (httpx.Response(200, text="bad"), 503)]:
            client = KKPhimClient("https://api.test", httpx.MockTransport(lambda request: response))
            with pytest.raises(HTTPException) as error:
                await client.detail("a")
            assert error.value.status_code == expected
            await client.close()
        def timeout(request):
            raise httpx.ReadTimeout("timeout", request=request)
        client = KKPhimClient("https://api.test", httpx.MockTransport(timeout))
        with pytest.raises(HTTPException) as error:
            await client.detail("a")
        assert error.value.status_code == 503
        await client.close()
        client = KKPhimClient("https://api.test", httpx.MockTransport(lambda r: httpx.Response(200, json={"data": {"items": [], "params": {}}})))
        assert (await client.listing(keyword="missing")).items == []
        await client.close()
    asyncio.run(run())


def test_endpoint_params_and_catalog_cache():
    requests = []
    def handle(request):
        requests.append(request)
        if request.url.path in ("/the-loai", "/quoc-gia"):
            return httpx.Response(200, json=[{"name": "Hành động", "slug": "hanh-dong"}])
        return httpx.Response(200, json={"items": []})
    async def run():
        client = KKPhimClient("https://api.test", httpx.MockTransport(handle))
        await client.listing(page=2)
        assert requests[-1].url.path == "/v1/api/danh-sach"
        assert dict(requests[-1].url.params) == {"page": "2", "limit": "24"}
        await client.listing(keyword="mai", category="hai", country="vn", year=2024)
        assert requests[-1].url.path == "/v1/api/tim-kiem"
        assert dict(requests[-1].url.params) == {"page": "1", "keyword": "mai", "limit": "24", "category": "hai", "country": "vn", "year": "2024"}
        await client.listing(category="hai", country="vn")
        assert requests[-1].url.path == "/v1/api/the-loai/hai"
        assert "category" not in requests[-1].url.params
        await client.listing(country="vn")
        assert requests[-1].url.path == "/v1/api/quoc-gia/vn"
        await client.listing(type="phim-bo")
        assert requests[-1].url.path == "/v1/api/danh-sach/phim-bo"
        await client.catalog("the-loai")
        count = len(requests)
        await client.catalog("the-loai")
        assert len(requests) == count
        await client.close()
    asyncio.run(run())
