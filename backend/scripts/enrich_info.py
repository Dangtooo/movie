"""Bounded, restartable metadata enrichment independent of viewer requests."""
import argparse
import asyncio
import logging
from sqlalchemy import text
from fastapi import HTTPException
from app.catalog_jobs import catalog_lock
from app.config import settings
from app.db import SessionLocal,engine
from app.kkphim import KKPhimClient
from app.nguonc import NguonCClient
from app.movie_info import candidates,metadata,save
from app.source_policy import SourceGuard,SourceCooldown


def capacity(factory,max_mib):
    with factory() as db:
        if db.bind.dialect.name!='postgresql':return True
        return db.scalar(text('SELECT pg_database_size(current_database())')) < max_mib*1024**2


async def enrich(factory,provider,client,limit,max_mib=440):
    guard=SourceGuard(factory,provider)
    guard.attach(client)
    done=0
    while done<limit:
        if not capacity(factory,max_mib):return done,'capacity'
        with factory() as db:
            batch=candidates(db,provider,min(25,limit-done))
        if not batch:break
        for slug,base,old,hero in batch:
            try:
                detail=await guard.call(client,lambda:client.detail(slug))
                if detail.slug!=slug:return done,'slug-mismatch'
                data={**metadata(detail,base),'ready':True}
                if hero and provider=='kk':
                    art=await client.artwork(slug)
                    data.update(artChecked=True,backdrops=art.model_dump()['backdrops'][:2] or old.get('backdrops',[]))
            except SourceCooldown:
                return done,'cooldown'
            except HTTPException as exc:
                if exc.status_code!=404:return done,'upstream-'+str(getattr(exc,'upstream_status',exc.status_code))
                data={**old,'ready':False,'artChecked':True}
            with factory.begin() as db:
                save(db,provider,slug,data)
            done+=1
            if done%25==0:print(provider,'metadata checked:',done,flush=True)
    return done,'limit' if done==limit else 'caught-up'


async def run(limit,max_mib):
    clients={'kk':KKPhimClient(settings.kkphim_base_url),'nc':NguonCClient(settings.nguonc_base_url)}
    try:
        with catalog_lock(SessionLocal) as acquired:
            if not acquired:raise SystemExit('Catalog busy; metadata not started.')
            for provider,client in clients.items():
                done,reason=await enrich(SessionLocal,provider,client,limit,max_mib)
                print(provider,'metadata checked:',done,'stop:',reason,flush=True)
    finally:
        await asyncio.gather(*(client.close() for client in clients.values()))
        engine.dispose()


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--limit',type=int,default=100,help='Maximum titles per provider (1–1000)')
    parser.add_argument('--max-mib',type=int,default=settings.movie_info_max_mib)
    args=parser.parse_args()
    if not 1<=args.limit<=1000 or args.max_mib<1:parser.error('Invalid limit or size')
    logging.getLogger('httpx').setLevel(logging.WARNING)
    try:asyncio.run(run(args.limit,args.max_mib))
    except Exception as exc:raise SystemExit('Metadata stopped: '+type(exc).__name__) from None
