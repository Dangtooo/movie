import asyncio
from unittest.mock import AsyncMock

import httpx
import pytest

from app.kkphim import KKPhimClient, normalize_artwork
from app.schemas import MovieArtwork


def test_prefers_real_4k_text_free_landscapes_and_preserves_responsive_sizes():
    result = normalize_artwork({"data": {"images": [
        {"type": "backdrop", "width": 1920, "height": 1080, "file_path": "/title.jpg", "iso_639_1": "en"},
        {"type": "backdrop", "width": 3840, "height": 2160, "file_path": "/clean.jpg"},
        {"type": "backdrop", "width": 1280, "height": 720, "file_path": "/small.jpg"},
        {"type": "poster", "width": 2000, "height": 3000, "file_path": "/poster.jpg"},
        {"type": "backdrop", "width": 640, "height": 360, "file_path": "/thumb.jpg"},
    ]}})
    assert result.backdrops[0].url == "https://image.tmdb.org/t/p/original/clean.jpg"
    assert result.backdrops[0].width == 3840
    assert "1280w" in result.backdrops[0].srcset and "3840w" in result.backdrops[0].srcset
    assert all("thumb" not in image.url and "poster" not in image.url for image in result.backdrops)
    assert result.backdrops[-1].url.endswith("/title.jpg")
    assert result.backdrops[1].srcset.count("1280w") == 1


def test_drops_unsafe_malformed_and_duplicate_artwork():
    image = {"type": "backdrop", "width": 1920, "height": 1080, "file_path": "/safe.jpg"}
    result = normalize_artwork({"data": {"images": [image, image,
        {**image, "file_path": "https://bad.test/image.jpg"},
        {**image, "file_path": "/../bad.jpg"},
        {**image, "width": "unknown"},
        {**image, "height": 0},
    ]}})
    assert len(result.backdrops) == 1
    assert normalize_artwork({}).backdrops == []


@pytest.mark.parametrize("status", [404, 503])
def test_optional_artwork_failure_does_not_break_movie_pages(status):
    async def run():
        calls = []
        def handle(request):
            calls.append(request.url.path)
            return httpx.Response(status)
        client = KKPhimClient("https://api.test", httpx.MockTransport(handle))
        assert (await client.artwork("phim-thu")).backdrops == []
        assert all(path == "/v1/api/phim/phim-thu/images" for path in calls)
        await client.close()
    asyncio.run(run())


def test_image_index_is_cached():
    async def run():
        calls = []
        def handle(request):
            calls.append(request)
            return httpx.Response(200, json={"data": {"images": []}})
        client = KKPhimClient("https://api.test", httpx.MockTransport(handle))
        await client.artwork("a")
        await client.artwork("a")
        assert len(calls) == 1
        await client.close()
    asyncio.run(run())


def test_artwork_api_requires_account_and_validates_slug(members):
    first, _, _ = members
    first.app.state.kk.artwork = AsyncMock(return_value=MovieArtwork())
    assert first.get("/api/movies/phim-thu/images").json() == {"backdrops": []}
    assert first.get("/api/movies/INVALID!/images").status_code == 422
