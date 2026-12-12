"""One staged cycle for Cloudflare cron; durable provider cooldown replaces busy retries."""
import asyncio
import argparse
import json
import logging
import os
import uuid
from contextlib import suppress
from sqlalchemy import update

from app.catalog import CatalogStore, UnifiedCatalog
from app.catalog_sync import sync_once
from app.config import settings
from app.db import CatalogState, SessionLocal, engine, insert_for, now
from app.kkphim import KKPhimClient
from app.nguonc import NguonCClient

log = logging.getLogger(__name__)


def heartbeat(owner, status, finish=False):
    with SessionLocal() as db, db.begin():
        if finish:
            # A newer lock owner may have started between sync_once returning and cleanup.
            db.execute(update(CatalogState).where(CatalogState.key == "runner", CatalogState.generation == owner)
                       .values(updated_at=now(), stats={**status, "owner": owner}))
            return
        values = dict(key="runner", generation=owner, updated_at=now(), stats={**status, "owner": owner})
        stmt = insert_for(db, CatalogState).values(**values)
        db.execute(stmt.on_conflict_do_update(index_elements=["key"],
            set_={k: v for k, v in values.items() if k != "key"}))


async def run(attempts=3):
    primary, secondary = KKPhimClient(settings.kkphim_base_url), NguonCClient(settings.nguonc_base_url)
    service = UnifiedCatalog(primary, secondary, CatalogStore(SessionLocal))
    owner = str(uuid.uuid4())

    async def monitor():
        while True:
            # Do not overwrite another runner's marker while waiting for the advisory lock.
            if service.sync_status.get("syncing"):
                try:
                    status=dict(service.sync_status)
                    log.info('Catalog heartbeat phase=%s completed=%s total=%s',
                        status.get('phase'),status.get('completed',0),status.get('total',0))
                    await asyncio.to_thread(heartbeat, owner, status)
                except Exception:
                    log.warning("Runner heartbeat unavailable; importer checkpoints remain authoritative.")
            await asyncio.sleep(15)

    task = asyncio.create_task(monitor())
    try:
        for attempt in range(attempts):
            try:
                result = await sync_once(service)
                if result is None:
                    raise SystemExit("Refresh deferred: another process owns the catalog lock. No import was performed; this is NOT a completed refresh.")
                else:
                    print(json.dumps({k: v for k, v in result.items() if k not in ("categories", "countries")}, ensure_ascii=False))
                return
            except Exception as exc:
                # No raw exception/DSN is logged; provider work and checkpoints remain durable.
                service.sync_status.update(phase="retrying", error="Đang chờ thử lại các phần lỗi; tiến độ và phim đã thêm được giữ.")
                log.warning("Import deferred (%s), attempt %s/%s", type(exc).__name__, attempt+1, attempts)
                if attempt + 1 == attempts:
                    raise SystemExit("Import paused. Re-run the same command to resume saved checkpoints.") from None
                # Source breakers/cursors are durable; never busy-retry a blocked origin.
                # The next scheduled/manual run resumes without resetting progress.
                raise SystemExit('Cycle deferred; re-run later after checking catalog-status.') from None
    finally:
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task
        try:
            with suppress(Exception):
                await asyncio.to_thread(heartbeat, owner, {**service.sync_status, "syncing": False}, True)
        finally:
            await asyncio.gather(primary.close(), secondary.close())
            engine.dispose()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--attempts", type=int, choices=range(1, 6), default=3,
                        help="Compatibility flag; a failed cycle is deferred, never busy-retried.")
    args = parser.parse_args()
    if not os.environ.get("DATABASE_URL"):
        parser.error("Set DATABASE_URL explicitly to the Supabase PostgreSQL URL; refusing to use a local fallback.")
    logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
    asyncio.run(run(args.attempts))
