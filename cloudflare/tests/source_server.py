"""Isolated contract-test metadata server: production validators/normalizers, fixture upstream."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))
import httpx
import uvicorn
from app.edge_sources import create_source_app

PAYLOAD = {"movie": {"slug": "phim-thu", "name": "Phim thử", "year": 2026, "poster_url": "a.jpg",
    "content": "<p>Nội dung <b>phim</b></p><script>not content</script>"},
    "episodes": [{"server_name": "Vietsub", "server_data": [
        {"slug": "1", "name": "Tập 1", "link_m3u8": "https://cdn.test/1.m3u8"},
        {"slug": "2", "name": "Tập 2", "link_embed": "https://embed.test/2"},
        {"slug": "empty", "name": "Không có nguồn"}]}]}

def upstream(request):
    from copy import deepcopy
    if request.url.path.startswith("/phim/"):
        value = deepcopy(PAYLOAD)
        value["movie"]["slug"] = request.url.path.rsplit("/", 1)[-1]
        return httpx.Response(200, json=value)
    if request.url.path.startswith("/api/film/"):
        return httpx.Response(200, json={"movie": {"slug": "nc-original", "name": "Phim bổ sung", "year": "2026",
            "category": {"format": {"group": {"name": "Định dạng"}, "list": [{"name": "Phim lẻ"}]},
                         "genre": {"group": {"name": "Thể loại"}, "list": [{"name": "Hành động"}]},
                         "country": {"group": {"name": "Quốc gia"}, "list": [{"name": "Việt Nam"}]}},
            "episodes": [{"server_name": "Vietsub", "items": [{"slug": "1", "name": "Tập 1", "m3u8": "https://nc.test/a.m3u8"}]}]}})
    if request.url.path.endswith("/images"):
        return httpx.Response(200, json={"data": {"images": []}})
    if request.url.path in ("/the-loai", "/quoc-gia"):
        return httpx.Response(200, json=[{"name": "Hành động", "slug": "hanh-dong"}])
    return httpx.Response(200, json={"data": {"items": [PAYLOAD["movie"]],
        "params": {"pagination": {"currentPage": 1, "totalItems": 1, "totalItemsPerPage": 24}}}})

if __name__ == "__main__":
    uvicorn.run(create_source_app(httpx.MockTransport(upstream)), host="127.0.0.1", port=int(sys.argv[1]), log_level="warning")
