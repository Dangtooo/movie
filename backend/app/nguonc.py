"""NguonC adapter. Only metadata is fetched; embeds/HLS remain direct browser requests."""
import asyncio
import hashlib
import math
from urllib.parse import quote

from fastapi import HTTPException
from pydantic import ValidationError

from .identity import fold, slugify
from .kkphim import KKPhimClient, card, normalize_detail, safe_url
from .schemas import MovieList, Pagination

# Equivalent labels use the same filter keys as the existing catalog.
ALIASES = {"hai": "hai huoc", "nhac": "am nhac", "lang man": "tinh cam", "gia tuong": "vien tuong", "khoa hoc vien tuong": "khoa hoc",
           "my": "au my", "ca na da": "canada", "italy": "y", "phi lip pin": "philippines",
           "bra xin": "brazil"}
FORMATS = {"phim le": "single", "phim bo": "series", "hoat hinh": "hoathinh", "tv shows": "tvshows", "phim hoat hinh": "hoathinh"}


def grouped_tags(raw, canonical=None):
    result = {"category": [], "country": [], "type": ""}
    groups = raw.get("category") or {}
    if not isinstance(groups, dict):
        return result
    for group in groups.values():
        label = fold((group.get("group") or {}).get("name"))
        for item in group.get("list") or []:
            name = str(item.get("name") or "").strip()
            key = fold(name)
            if label == "dinh dang":
                result["type"] = FORMATS.get(key, "")
            elif label in ("the loai", "quoc gia") and name:
                field = "category" if label == "the loai" else "country"
                canonical_key = ALIASES.get(key, key)
                tag = (canonical or {}).get(field, {}).get(canonical_key)
                result[field].append(tag or {"name": name, "slug": canonical_key.replace(" ", "-")})
    if any(tag["slug"] == "hoat-hinh" for tag in result["category"]):
        result["type"] = "hoathinh"
    return result


def as_raw(raw, canonical=None):
    tags = grouped_tags(raw, canonical)
    year = str(raw.get("year") or "")
    return {"_id": "nc-" + hashlib.sha256(str(raw.get("slug")).encode()).hexdigest()[:24],
            "slug": raw["slug"], "name": raw["name"], "origin_name": raw.get("original_name") or "",
            "year": int(year) if year.isdigit() and 1880 <= int(year) <= 2100 else None,
            # This API calls the portrait "thumb" and the landscape "poster", opposite to KKPhim.
            "poster_url": safe_url(raw.get("thumb_url") or raw.get("thumb_url_webp")),
            "thumb_url": safe_url(raw.get("poster_url") or raw.get("poster_url_webp")),
            "quality": raw.get("quality") or "", "lang": raw.get("language") or "",
            "episode_current": raw.get("current_episode") or "", "time": raw.get("time") or "",
            "tmdb": raw.get("tmdb") or {}, "imdb": raw.get("imdb") or {},
            "modified": {"time": raw.get("modified") or ""},
            "category": tags["category"], "country": tags["country"],
            "type": tags["type"] or {"movie":"single","tv":"series"}.get((raw.get("tmdb") or {}).get("type"), ""),
            "content": raw.get("description") or "", "actor": raw.get("casts"), "director": raw.get("director"),
            "episode_total": raw.get("total_episodes"), "status": raw.get("status") or "",
            "trailer_url": safe_url(raw.get("trailer_url"))}


def normalize_list(payload):
    p = payload["paginate"]
    size = int(p.get("items_per_page") or 10)
    total = int(p["total_items"])
    items = []
    for movie in payload["items"]:
        raw = as_raw(movie)
        # A multi-episode entry supplies a coarse TV identity before full genre/format
        # normalization. Episode lists are fetched only when opening a movie.
        if not raw["type"] and str(movie.get("total_episodes") or "").isdigit() and int(movie["total_episodes"]) > 1:
            raw["type"] = "series"
        items.append(card(raw, "https://img.nguonc.com"))
    return MovieList(items=items,
                     pagination=Pagination(currentPage=p.get("current_page", 1), totalItems=total,
                                           totalPages=p.get("total_page", math.ceil(total / size)), totalItemsPerPage=size))


def detail(payload, canonical=None):
    movie = payload["movie"]
    groups = []
    source_groups=movie.get("episodes") or []
    if isinstance(source_groups,dict):source_groups=[source_groups] if any(k in source_groups for k in ("items","server_data")) else list(source_groups.values())
    for group in source_groups:
        if not isinstance(group,dict):continue
        groups.append({"server_name": group.get("server_name") or "Server", "server_data": [
            {"name": episode.get("name"), "slug": episode.get("slug"),
             "link_embed": episode.get("embed") or episode.get("link_embed"),
             "link_m3u8": episode.get("m3u8") or episode.get("link_m3u8")}
            for episode in group.get("items") or group.get("server_data") or [] if isinstance(episode,dict)]})
    result = normalize_detail({"movie": as_raw(movie, canonical), "episodes": groups})
    # Do not collide with another provider's server IDs when episode names happen to match.
    for server in result.episodes:
        server.id = hashlib.sha256(("nc:" + server.id).encode()).hexdigest()[:16]
    return result


class NguonCClient(KKPhimClient):
    def __init__(self, base_url, transport=None):
        super().__init__(base_url, transport)
        self.requests = asyncio.Semaphore(1)
        import os
        self.rate_interval = max(0, float(os.getenv("NGUONC_RATE_SECONDS", "2"))) if transport is None else 0
        self.canonical = {}

    async def listing(self, page=1):
        try:
            return normalize_list(await self.get("/api/films/phim-moi-cap-nhat", {"page": page}, ttl=30))
        except (ValueError, TypeError, KeyError, ValidationError) as exc:
            raise HTTPException(503, "Dữ liệu danh sách tạm thời không hợp lệ.") from exc

    async def detail(self, slug, refresh=False):
        if refresh:
            path="/api/film/" + quote(slug, safe="")
            self.cache={k:v for k,v in self.cache.items() if k[0]!=path}
        try:
            payload = await self.get("/api/film/" + quote(slug, safe=""), ttl=120, detail=True)
        except HTTPException as exc:
            if exc.status_code==404:
                raise HTTPException(404,"Nguồn hiện tại không còn cung cấp thông tin phim này. Vui lòng thử lại sau.") from None
            raise
        if not payload.get("movie"):
            raise HTTPException(404, "Không tìm thấy phim.")
        try:
            return detail(payload, self.canonical)
        except (ValueError, TypeError, KeyError, ValidationError) as exc:
            raise HTTPException(503, "Dữ liệu phim tạm thời không hợp lệ.") from exc
