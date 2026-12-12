"""Only metadata is proxied. Video and artwork stay on the source CDN."""
import hashlib
import asyncio
import math
import re
import time
import random
import os
import logging


class RedactApiKeys(logging.Filter):
    def filter(self, record):
        message=record.getMessage()
        if 'api_key=' in message:
            record.msg=re.sub(r'([?&]api_key=)[^&\s\x22\x27]+',lambda match:match.group(1)+'[REDACTED]',message)
            record.args=()
        return True


logging.getLogger('httpx').addFilter(RedactApiKeys())
from urllib.parse import quote, urljoin, urlparse

import httpx
from bs4 import BeautifulSoup
from fastapi import HTTPException
from pydantic import ValidationError

from .schemas import Backdrop, MovieArtwork, MovieCard, MovieDetail, MovieList, Pagination, Server, Episode


def safe_url(value):
    value = str(value or "").strip()
    parsed = urlparse(value)
    return value if parsed.scheme in ("http", "https") and parsed.netloc and not parsed.username else ""


def image_url(value, base="https://phimimg.com"):
    if not value:
        return ""
    if str(value).startswith(("http:", "https:")):
        return safe_url(value)
    if str(value).startswith("//"):
        return safe_url("https:" + value)
    if ":" in str(value):
        return ""
    base = safe_url(base) or "https://phimimg.com"
    if str(value).startswith("/") or str(value).startswith(("uploads/", "upload/")):
        return urljoin(base, "/" + str(value).lstrip("/"))
    # pathImage may already include /uploads/movies/; APP_DOMAIN_CDN_IMAGE is an origin.
    if urlparse(base).path in ("", "/"):
        base = base.rstrip("/") + "/uploads/movies/"
    return urljoin(base.rstrip("/") + "/", str(value))


def names(values):
    if isinstance(values, str):
        values = values.split(",")
    missing = {"đang cập nhật", "đang cập nhật.", "n/a", "không rõ", ""}
    return [str(value).strip() for value in values or [] if str(value).strip().lower() not in missing]


def card(raw, image_base):
    values = {key: raw.get(key) or "" for key in (
        "slug", "name", "origin_name", "quality", "episode_current", "lang", "type"
    )}
    tmdb = raw.get("tmdb") or {}
    imdb = raw.get("imdb") or {}
    rating = tmdb.get("vote_average") or imdb.get("vote_average") or None
    values.update(category=raw.get("category") or [], country=raw.get("country") or [],
                  time=raw.get("time") if any(c.isdigit() for c in str(raw.get("time") or "")) else "", trailer_url=safe_url(raw.get("trailer_url")),
                  rating=float(rating) if rating and 0 < float(rating) <= 10 else None,
                  rating_source="TMDB" if tmdb.get("vote_average") else "IMDb" if rating else "",
                  tmdb_id=str(tmdb.get("id") or ""), tmdb_type=tmdb.get("type") or "",
                  tmdb_season=int(tmdb["season"]) if str(tmdb.get("season", "")).isdigit() else None, imdb_id=str(imdb.get("id") or ""),
                  modified_at=(raw.get("modified") or {}).get("time") or "",
                  age_rating=str(raw.get("age_rating") or ""),
                  source_id=raw.get("_id"), year=raw.get("year") or None,
                  poster_url=image_url(raw.get("poster_url") or raw.get("thumb_url"), image_base),
                  thumb_url=image_url(raw.get("thumb_url") or raw.get("poster_url"), image_base))
    return MovieCard(**values)


def normalize_list(payload):
    data = payload.get("data") if isinstance(payload.get("data"), dict) else payload
    if not isinstance(data.get("items"), list):
        raise ValueError("Missing items in upstream response")
    base = data.get("APP_DOMAIN_CDN_IMAGE") or payload.get("pathImage") or "https://phimimg.com"
    p = data.get("params", {}).get("pagination") or data.get("pagination") or {}
    total, size = p.get("totalItems"), p.get("totalItemsPerPage")
    pages = p.get("totalPages")
    if pages is None and total is not None and size and int(size) > 0:
        pages = math.ceil(int(total) / int(size))
    return MovieList(items=[card(m, base) for m in data["items"]], pagination=Pagination(
        currentPage=p.get("currentPage", 1), totalPages=pages,
        totalItems=total, totalItemsPerPage=size))


def normalize_artwork(payload):
    """Use actual landscape artwork from KKPhim's image index, never upscale a thumbnail."""
    data = payload.get("data") or {}
    candidates = []
    seen = set()
    for image in data.get("images") or []:
        if not isinstance(image, dict):
            continue
        path = str(image.get("file_path") or "")
        try:
            width, height = int(image.get("width") or 0), int(image.get("height") or 0)
        except (TypeError, ValueError):
            continue
        if (image.get("type") != "backdrop" or width < 1280 or height < 720
                or not 1.4 <= width / height <= 2.2
                or not re.fullmatch(r"/[A-Za-z0-9_-]+\.(?:jpg|jpeg|png|webp)", path)
                or path in seen):
            continue
        seen.add(path)
        root = "https://image.tmdb.org/t/p/"
        url = root + "original" + path
        backdrop = Backdrop(url=url, width=width, height=height,
                            srcset=f"{root}w780{path} 780w, {root}w1280{path} 1280w, {url} {width}w" if width > 1280
                            else f"{root}w780{path} 780w, {url} {width}w")
        # Prefer text-free artwork, then genuine resolution (up to 4K before byte-heavy 8K).
        candidates.append((bool(image.get("iso_639_1")), -min(width, 3840), width, backdrop))
    candidates.sort(key=lambda item: item[:3])
    return MovieArtwork(backdrops=[item[3] for item in candidates[:5]])


def normalize_detail(payload):
    raw = payload["movie"]
    base = payload.get("pathImage") or "https://phimimg.com"
    soup = BeautifulSoup(raw.get("content") or "", "html.parser")
    for tag in soup(["script", "style", "iframe", "object"]):
        tag.decompose()
    servers = []
    for index, group in enumerate(payload.get("episodes") or []):
        if not isinstance(group,dict):continue
        name = group.get("server_name") or f"Server {index + 1}"
        # Stable across ordering changes; distinguish duplicate server names as well.
        occurrence = sum(s.server_name == name for s in servers)
        sid = hashlib.sha256(f"{name}:{occurrence}".encode()).hexdigest()[:16]
        eps = [Episode(slug=str(e.get("slug") or i), name=str(e.get("name") or e.get("slug") or "Tập"),
                       link_m3u8=safe_url(("https:" if str(e.get("link_m3u8") or "").startswith("//") else "")+str(e.get("link_m3u8") or "")),
                       link_embed=safe_url(("https:" if str(e.get("link_embed") or "").startswith("//") else "")+str(e.get("link_embed") or "")))
               for i, e in enumerate(group.get("server_data") or []) if isinstance(e,dict)]
        servers.append(Server(id=sid, server_name=name, server_data=eps))
    return MovieDetail(**card(raw, base).model_dump(), status=raw.get("status") or "", content=soup.get_text(" ", strip=True),
                       actor=names(raw.get("actor")), director=names(raw.get("director")),
                       episode_total=str(raw.get("episode_total") or ""),
                       episodes=servers)


class UpstreamError(HTTPException):
    """Keep the existing public 503/Vietnamese text; preserve cause for the breaker."""
    def __init__(self, detail, upstream_status=503, headers=None, reason='http'):
        super().__init__(503, detail, headers=headers)
        self.upstream_status = upstream_status
        self.reason = reason


class KKPhimClient:
    def __init__(self, base_url, transport=None):
        self.http = httpx.AsyncClient(base_url=base_url.rstrip("/"), timeout=httpx.Timeout(20, connect=8),
                                      follow_redirects=True, transport=transport,
                                      headers={"Accept": "application/json", "User-Agent": "Cinevo-Metadata/1.0 (metadata-only; respects Retry-After)"},
                                      limits=httpx.Limits(max_connections=8, max_keepalive_connections=6))
        self.requests = asyncio.Semaphore(6)
        self.rate_interval = max(0, float(os.getenv("KKPHIM_RATE_SECONDS", ".5"))) if transport is None else 0
        self.source_guard = None
        self.max_attempts = 2
        self.request_count = 0
        self.rate_lock = asyncio.Lock()
        self.next_request = 0
        self.cache = {}

    async def close(self):
        await self.http.aclose()

    async def get(self, path, params=None, ttl=0, detail=False, headers=None):
        key = (path, tuple(sorted((params or {}).items())))
        cached = self.cache.get(key)
        if cached and cached[0] > time.monotonic():
            return cached[1]
        for attempt in range(self.max_attempts):
            if self.source_guard:
                await asyncio.to_thread(self.source_guard.before)
            response = None
            error = None
            try:
                async with self.requests:
                    async with self.rate_lock:
                        if self.rate_interval:
                            await asyncio.sleep(max(0, self.next_request-time.monotonic()))
                            self.next_request = time.monotonic()+self.rate_interval*random.uniform(1,1.3)
                    self.request_count += 1
                    response = await self.http.get(path, params=params, headers=headers)
                if response.status_code == 403:
                    raise UpstreamError("Máy chủ nguồn đang chặn truy cập. Vui lòng thử lại sau hoặc chọn nguồn khác.",
                                        403, {"Retry-After": response.headers["Retry-After"]} if "Retry-After" in response.headers else None)
                if response.status_code == 429:
                    raise UpstreamError("Nguồn phim đang giới hạn yêu cầu. Vui lòng thử lại sau.", 429,
                                        {"Retry-After": response.headers.get("Retry-After","30")})
                if response.status_code == 404 and detail:
                    if self.source_guard:
                        await asyncio.to_thread(self.source_guard.after)
                    raise HTTPException(404, "Không tìm thấy phim.")
                response.raise_for_status()
                data = response.json()
                if not isinstance(data,(dict,list)):
                    raise ValueError("Invalid JSON object")
                if isinstance(data,dict) and (data.get("status") is False or data.get("status") == "error"):
                    if detail:
                        if self.source_guard:
                            await asyncio.to_thread(self.source_guard.after)
                        raise HTTPException(404,"Không tìm thấy phim.")
                    raise ValueError("Upstream rejected request")
            except HTTPException as exc:
                if exc.status_code == 404:
                    raise
                error = exc
            except (httpx.HTTPError, ValueError) as exc:
                error = UpstreamError("Nguồn phim tạm thời không phản hồi. Vui lòng thử lại.",
                                      response.status_code if response is not None and response.status_code >= 400 else 503,
                                      reason='transport' if response is None else 'invalid_response' if isinstance(exc,ValueError) else 'http')
            if self.source_guard and (error or not getattr(self,'_guard_operation_depth',0)):
                await asyncio.to_thread(self.source_guard.after,error)
            if error:
                # Ingest uses one physical attempt. Interactive legacy adapters keep
                # one transient retry, but never retry a block/limit inside this loop.
                if getattr(error,"upstream_status",503) in (502,503,504) and attempt+1 < self.max_attempts:
                    await asyncio.sleep(.2)
                    continue
                raise error
            if ttl:
                if len(self.cache) > 256:
                    self.cache = {k:v for k,v in self.cache.items() if v[0] > time.monotonic()}
                    if len(self.cache) > 256:
                        self.cache.clear()
                self.cache[key] = (time.monotonic()+ttl,data)
            return data

    async def catalog(self, kind):
        raw = await self.get("/" + kind, ttl=300)
        try:
            items = raw if isinstance(raw, list) else raw["data"]["items"]
            return [{"name": r["name"], "slug": r["slug"]} for r in items]
        except (KeyError, TypeError) as exc:
            raise HTTPException(503, "Danh mục nguồn không hợp lệ.") from exc

    async def listing(self, page=1, keyword="", type="", category="", country="", year=None,
                      sort_field="", sort_type="desc", limit=24):
        params = {"page": page}
        # The unfiltered v1 catalog includes every type and all source pages.
        if keyword:
            path = "/v1/api/tim-kiem"
            params.update(keyword=keyword, limit=limit)
        elif type:
            path = "/v1/api/danh-sach/" + quote(type, safe="")
        elif category:
            path = "/v1/api/the-loai/" + quote(category, safe="")
        elif country:
            path = "/v1/api/quoc-gia/" + quote(country, safe="")
        else:
            path = "/v1/api/danh-sach"
        if path.startswith("/v1/"):
            params["limit"] = limit
            if sort_field or sort_type == "asc":
                params.update(sort_field=sort_field or "modified.time", sort_type=sort_type)
            params.update({k: v for k, v in {"category": category, "country": country, "year": year}.items() if v})
            if path.startswith("/v1/api/the-loai/"):
                params.pop("category", None)
            if path.startswith("/v1/api/quoc-gia/"):
                params.pop("country", None)
        try:
            return normalize_list(await self.get(path, params, ttl=30))
        except (ValueError, TypeError, KeyError, ValidationError) as exc:
            raise HTTPException(503, "Dữ liệu danh sách từ nguồn không hợp lệ.") from exc

    async def artwork(self, slug):
        try:
            raw = await self.get("/v1/api/phim/" + quote(slug, safe="") + "/images", ttl=3600, detail=True)
            return normalize_artwork(raw)
        except (HTTPException, ValueError, TypeError, AttributeError):
            # Optional artwork must never prevent browsing or playback.
            return MovieArtwork()

    async def detail(self, slug, refresh=False):
        if refresh:
            path="/phim/" + quote(slug, safe="")
            self.cache={k:v for k,v in self.cache.items() if k[0]!=path}
        raw = await self.get("/phim/" + quote(slug, safe=""), ttl=60, detail=True)
        if not raw.get("movie"):
            raise HTTPException(404, "Không tìm thấy phim.")
        try:
            return normalize_detail(raw)
        except (ValueError, TypeError, KeyError, ValidationError) as exc:
            raise HTTPException(503, "Dữ liệu phim từ nguồn không hợp lệ.") from exc
