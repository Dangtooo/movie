"""Small homepage snapshot, built off-request. Editorial picks are never labelled ranks."""
import asyncio
import re
import uuid
from datetime import datetime, timezone
from .identity import fold
from .schemas import MovieCard
from .db import CatalogState, insert_for, now

# Search actual catalog records, not synthetic cards. These are explicit editorial
# franchise/title seeds, NOT measured popularity, view counts or a daily ranking.
SEEDS = [
    ("Mưa đỏ", ("mua do","red rain")),
    ("Nhà gia tiên", ("nha gia tien","the ancestral home")),
    ("Tử chiến trên không", ("tu chien tren khong","hijacked")),
    ("Địa đạo", ("dia dao","cu chi")),
    ("Squid Game", ("squid game","tro choi con muc")),
    ("Wednesday", ("wednesday",)),
    ("Stranger Things", ("stranger things","cau be mat tich")),
    ("One Piece", ("one piece",)),
    ("Solo Leveling", ("solo leveling","thang cap mot minh")),
    ("Demon Slayer", ("demon slayer","kimetsu no yaiba","thanh guom diet quy")),
    ("Zootopia", ("zootopia","phi vu dong troi")),
    ("Avatar", ("avatar the way of water","avatar fire and ash","avatar dong chay cua nuoc","avatar lua va tro tan")),
]


# Pin the original series when a search also returns reality shows, LEGO shorts or
# unrelated spin-offs. A missing ID may fall back only to an exact base title.
SERIES_IDS={"Squid Game":("93405",),"Wednesday":("119051",),"Stranger Things":("66732",),
            "One Piece":("111110","37854"),"Solo Leveling":("127532",)}
def matches_pick(movie,query,aliases):
    if query in {"Mưa đỏ","Nhà gia tiên","Tử chiến trên không","Địa đạo"} and movie.year!=2025:return False
    if query in SERIES_IDS:
        if movie.tmdb_id:return movie.tmdb_id in SERIES_IDS[query] and movie.tmdb_type=="tv"
        titles=[re.sub(r"\b(?:phan|season|ss|mua)\s*\d+\b","",fold(t)).strip() for t in (movie.name,movie.origin_name)]
        return any(title in aliases for title in titles)
    return any((" "+alias+" ") in (" "+fold(movie.name+" "+movie.origin_name)+" ") for alias in aliases)


def eligible(movie, year):
    if not movie.slug or not movie.poster_url or movie.year and movie.year>year:return False
    episode=fold(movie.episode_current)
    if any(s in episode for s in ("trailer","chua chieu","sap chieu","coming soon")):return False
    # Do not fill the billboard with low-duration vertical/micro-drama updates.
    minutes=re.search(r"\d+",movie.time)
    if movie.type=="series" and minutes and 0<int(minutes[0])<10:return False
    return True


def unique(movies):
    return list({m.slug:m for m in movies}.values())


def empty_home():
    return {"ready":False,"hero":[],"featured":[],"new_movies":[],"new_series":[],
            "animation":[],"television":[],"recent":[],"selection":"editorial","generatedAt":None}


async def build_home(primary, year=None):
    year=year or datetime.now(timezone.utc).year
    semaphore=asyncio.Semaphore(2)
    async def listing(**params):
        async with semaphore:
            try:return (await primary.listing(**params)).items
            except Exception:return []
    kinds=("phim-le","phim-bo","hoat-hinh","tv-shows")
    requests=[listing(type=kind,year=y,limit=24) for kind in kinds for y in (year,year-1)]
    pages=await asyncio.gather(*requests)
    groups={}
    for offset,kind in enumerate(kinds):
        movies=unique([*pages[offset*2],*pages[offset*2+1]])
        groups[kind]=[m for m in movies if eligible(m,year) and m.year and year-1<=m.year<=year]
        groups[kind].sort(key=lambda m:(m.year,m.modified_at),reverse=True)
    async def pick(query,aliases):
        candidates=await listing(keyword=query,limit=24)
        matched=[m for m in candidates if eligible(m,year) and matches_pick(m,query,aliases)]
        matched.sort(key=lambda m:(m.year or 0,m.modified_at),reverse=True)
        return matched[0] if matched else None
    curated=[m for m in await asyncio.gather(*(pick(query,aliases) for query,aliases in SEEDS)) if m]
    curated=unique(curated)
    recent=unique(groups["phim-le"]+groups["phim-bo"]+groups["hoat-hinh"])
    recent.sort(key=lambda m:(m.year or 0,m.modified_at),reverse=True)
    # Famous recent films first, then genuinely recent releases. No random reshuffling.
    fresh_curated=sorted([m for m in curated if m.year and m.year>=year-1],key=lambda m:(m.year,m.modified_at),reverse=True)
    hero=unique(fresh_curated+recent+[m for m in curated if m not in fresh_curated])[:6]
    card=lambda m:MovieCard(**m.model_dump()).model_dump(exclude_defaults=True)
    return {"ready":bool(hero),"hero":[card(m) for m in hero],"featured":[card(m) for m in curated],
            "new_movies":[card(m) for m in groups["phim-le"][:18]],
            "new_series":[card(m) for m in groups["phim-bo"][:18]],
            "animation":[card(m) for m in groups["hoat-hinh"][:18]],
            "television":[card(m) for m in groups["tv-shows"][:18]],
            "recent":[card(m) for m in recent[:24]],"selection":"editorial",
            "generatedAt":datetime.now(timezone.utc).isoformat()}


def save_home(store, payload):
    if not payload["ready"]:return False  # Preserve the last usable snapshot during outages.
    with store.factory() as db, db.begin():
        values=dict(key="home",generation=str(uuid.uuid4()),updated_at=now(),stats=payload)
        stmt=insert_for(db,CatalogState).values(**values)
        db.execute(stmt.on_conflict_do_update(index_elements=["key"],set_={k:v for k,v in values.items() if k!="key"}))
    return True


def read_home(store):
    with store.factory() as db:
        row=db.get(CatalogState,"home")
        return row.stats if row else empty_home()


async def refresh_home(primary,store):
    payload=await build_home(primary)
    await asyncio.to_thread(save_home,store,payload)
    return payload
