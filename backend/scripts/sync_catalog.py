"""Refresh the complete merged metadata catalog, without downloading video."""
import asyncio
import json
import logging

from app.catalog import CatalogStore, UnifiedCatalog
from app.catalog_sync import sync_once
from app.config import settings
from app.db import SessionLocal, engine
from app.kkphim import KKPhimClient
from app.nguonc import NguonCClient


async def main():
    primary = KKPhimClient(settings.kkphim_base_url)
    secondary = NguonCClient(settings.nguonc_base_url)
    service = UnifiedCatalog(primary, secondary, CatalogStore(SessionLocal))
    try:
        result = await sync_once(service)
        if result is None:
            print("A refresh is already running. Check GET /api/catalog-status.")
        else:
            print(json.dumps({key: value for key, value in result.items() if key not in ('categories', 'countries')}, ensure_ascii=False))
    finally:
        await asyncio.gather(primary.close(), secondary.close())
        engine.dispose()


if __name__ == '__main__':
    logging.basicConfig(level=logging.INFO, format='%(levelname)s: %(message)s')
    asyncio.run(main())
