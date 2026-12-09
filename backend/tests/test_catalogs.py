import asyncio
import httpx
import pytest
from app.kkphim import KKPhimClient


@pytest.mark.parametrize("wrapped", [False, True])
def test_catalog_shapes(wrapped):
    async def run():
        items = [{"slug": "hanh-dong", "name": "Hành động"}]
        payload = {"status": "success", "data": {"items": items}} if wrapped else items
        client = KKPhimClient("https://api.test", httpx.MockTransport(lambda r: httpx.Response(200, json=payload)))
        assert await client.catalog("the-loai") == items
        await client.close()
    asyncio.run(run())
