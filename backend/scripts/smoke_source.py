"""Run explicitly, never in the offline unit-test suite."""
import argparse
import asyncio
from collections import Counter
from app.config import settings
from app.kkphim import KKPhimClient


async def audit_catalog(client):
    """Read every catalog page, with only two concurrent workers.

    Keeps IDs only in memory; never downloads video or writes to the application's DB.
    """
    first = await client.listing(sort_field="_id", sort_type="asc")
    pages, expected = first.pagination.totalPages, first.pagination.totalItems
    assert pages and expected, "Source omitted total catalog pagination"
    seen = {movie.source_id or movie.slug for movie in first.items}
    types = Counter(movie.type for movie in first.items)
    count, checked, failures = len(first.items), 1, []
    source_totals = {expected}
    queue = asyncio.Queue()
    for page in range(2, pages + 1):
        queue.put_nowait(page)
    async def worker():
        nonlocal count, checked
        while not queue.empty():
            page = queue.get_nowait()
            try:
                result = await client.listing(page=page, sort_field="_id", sort_type="asc")
                assert result.pagination.currentPage == page and result.items, "Empty or wrong source page"
                source_totals.add(result.pagination.totalItems)
                count += len(result.items)
                seen.update(movie.source_id or movie.slug for movie in result.items)
                types.update(movie.type for movie in result.items)
                checked += 1
                if checked % 200 == 0:
                    print(f"Catalog: {checked}/{pages} pages, {len(seen)} unique movies", flush=True)
            except Exception as exc:
                failures.append((page, str(exc)))
            finally:
                queue.task_done()
            await asyncio.sleep(.1)
    print(f"Auditing {expected} movies across {pages} source pages", flush=True)
    await asyncio.gather(worker(), worker())
    final = await client.listing(sort_field="_id", sort_type="asc")
    source_totals.add(final.pagination.totalItems)
    print(f"Catalog complete: pages={checked}/{pages}, records={count}, unique={len(seen)}, source_totals={sorted(source_totals)}; types={dict(types)}; failures={len(failures)} {failures[:5]}", flush=True)
    assert not failures, "Some source pages could not be read"
    if len(source_totals) == 1:
        assert count == len(seen) == expected, "Catalog coverage mismatch"
    else:
        print("Source catalog changed during scan; all pages were read, but this is not an immutable snapshot.", flush=True)


async def main(full_catalog=False):
    client = KKPhimClient(settings.kkphim_base_url)
    try:
        if full_catalog:
            await audit_catalog(client)
            return
        categories, countries = await asyncio.gather(client.catalog("the-loai"), client.catalog("quoc-gia"))
        print(f"Catalogs: {len(categories)} categories, {len(countries)} countries")
        latest = await client.listing()
        print(f"Latest: {len(latest.items)} items, pagination={latest.pagination.model_dump()}")
        search = await client.listing(keyword="mai")
        assert search.items, "Live search returned no items"
        movie = await client.detail(search.items[0].slug)
        print(f"Search detail: {movie.slug}; servers={len(movie.episodes)}")
        for kind in ("phim-le", "phim-bo", "hoat-hinh", "tv-shows"):
            listing = await client.listing(type=kind)
            assert listing.items, f"{kind} returned no items"
            detail = await client.detail(listing.items[0].slug)
            count = sum(len(s.server_data) for s in detail.episodes)
            print(f"{kind}: {detail.slug}; {len(detail.episodes)} servers; {count} episodes")
        for label, filters in (("category", {"category": categories[0]["slug"]}),
                               ("country", {"country": countries[0]["slug"]}),
                               ("year", {"year": 2024}),
                               ("filtered search", {"keyword": "mai", "country": "viet-nam"})):
            result = await client.listing(**filters)
            print(f"{label}: {len(result.items)} items; pages={result.pagination.totalPages}")
    finally:
        await client.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--full-catalog", action="store_true", help="Audit every KKPhim catalog page (several minutes)")
    asyncio.run(main(parser.parse_args().full_catalog))
