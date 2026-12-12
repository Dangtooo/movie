"""Optional real TMDB rankings, matched to playable KKPhim entries. No fabricated ranks."""
import asyncio
from fastapi import HTTPException
from .kkphim import normalize_detail


async def discover(client, key):
    if not key:
        return {"configured": False, "trending": [], "popular": [], "top_rated": []}
    async def row(path, count, default_type):
        token=key.strip()
        bearer=token.startswith('eyJ') and token.count('.')==2
        payload = await client.get("https://api.themoviedb.org/3/" + path,
                                   {"language":"vi-VN",**({} if bearer else {"api_key":token})}, ttl=600,
                                   **({'headers':{'Authorization':'Bearer '+token}} if bearer else {}))
        async def resolve(item, rank):
            kind = item.get("media_type", default_type)
            if kind not in ("tv", "movie"):
                return None
            try:
                raw = await client.get(f"/tmdb/{kind}/{int(item['id'])}", ttl=600, detail=True)
                movie = normalize_detail(raw)
                if item.get("backdrop_path"):
                    movie.thumb_url = "https://image.tmdb.org/t/p/w1280" + item["backdrop_path"]
                movie.rank = rank
                return movie.model_dump()
            except (HTTPException, KeyError, TypeError, ValueError):
                return None
        matches = await asyncio.gather(*(resolve(item, i + 1) for i, item in enumerate(payload.get("results", [])[:count])))
        return [movie for movie in matches if movie]
    trending, popular, top_rated = await asyncio.gather(row("trending/all/day", 10, "movie"),
        row("movie/popular", 12, "movie"), row("movie/top_rated", 12, "movie"))
    return {"configured": True, "trending": trending, "popular": popular, "top_rated": top_rated}
