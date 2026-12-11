"""Shared CLI dispatcher: explicit stages under the same PostgreSQL advisory lock."""
import argparse
import asyncio
import json
import logging
from app.catalog import CatalogStore, UnifiedCatalog
from app.catalog_jobs import catalog_lock
from app.config import settings
from app.db import SessionLocal, engine
from app.ingest import ingest_provider, seed_legacy
from app.dedup import deduplicate, resolve_ambiguous
from app.tmdb_catalog import resolve_tmdb
from app.catalog_publish import publish, readiness
from app.kkphim import KKPhimClient
from app.nguonc import NguonCClient
from app.source_policy import SourceCooldown


async def run(command,args):
    primary=KKPhimClient(settings.kkphim_base_url)
    secondary=NguonCClient(settings.nguonc_base_url)
    try:
        with catalog_lock(SessionLocal) as acquired:
            if not acquired:
                raise RuntimeError('A catalog command is already running')
            if command=='seed_staging':
                seed_legacy(SessionLocal)
                return {'seeded':True,'note':'This does not mark an upstream backfill as complete.'}
            if command=='ingest':
                result={}
                for provider,client in [('kk',primary),('nc',secondary)]:
                    if args.provider not in (provider,'all'):continue
                    try:result[provider]=await ingest_provider(client,SessionLocal,provider,full=args.full)
                    except SourceCooldown:result[provider]={'cooldown':True}
                    except Exception as error:result[provider]={'deferred':True,'errorType':type(error).__name__}
                return result
            if command=='dedup':return deduplicate(SessionLocal,all=args.all)
            if command=='resolve_ambiguous':return await resolve_ambiguous(secondary,SessionLocal,limit=args.limit)
            if command=='resolve_tmdb':return await resolve_tmdb(SessionLocal,limit=args.limit,retry=args.retry)
            if command=='publish':
                if args.activate_tmdb:
                    print(json.dumps(readiness(SessionLocal),ensure_ascii=False))
                    if input('Type ACTIVATE to use the TMDB-only catalog (aliases/history are retained): ')!='ACTIVATE':
                        return {'cancelled':True}
                return publish(SessionLocal,activate=args.activate_tmdb)
            if command=='sync_catalog':
                from app.catalog_pipeline import cycle
                return await cycle(UnifiedCatalog(primary,secondary,CatalogStore(SessionLocal)))
            raise ValueError('Unknown command')
    finally:
        await asyncio.gather(primary.close(),secondary.close())
        engine.dispose()


def main(command):
    parser=argparse.ArgumentParser(description='Cinevo staged catalog: '+command)
    if command=='ingest':
        parser.add_argument('--provider',choices=['kk','nc','all'],default='all')
        parser.add_argument('--full',action='store_true',help='Start/resume a rare full scan, not a delta')
    if command=='dedup':parser.add_argument('--all',action='store_true')
    if command in ('resolve_ambiguous','resolve_tmdb'):
        parser.add_argument('--limit',type=int,default=50 if command=='resolve_ambiguous' else settings.tmdb_resolve_limit)
    if command=='resolve_tmdb':parser.add_argument('--retry',action='store_true')
    if command=='publish':parser.add_argument('--activate-tmdb',action='store_true')
    args=parser.parse_args()
    logging.basicConfig(level=logging.INFO,format='%(levelname)s: %(message)s')
    try:
        print(json.dumps(asyncio.run(run(command,args)),ensure_ascii=False,default=str))
    except (KeyboardInterrupt,EOFError):
        raise SystemExit('Cancelled; completed checkpoints retained.') from None
    except Exception as error:
        # Never print credentials, SQL or upstream URL query tokens.
        raise SystemExit('Catalog command deferred ('+type(error).__name__+'); check status and saved checkpoints.') from None
