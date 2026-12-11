"""Opt-in scale check; run inside a 512MiB container against an isolated PG test schema."""
import os
import pytest
from sqlalchemy import select,func
from sqlalchemy.orm import sessionmaker
from app.db import SourceItem,SourceTitle,TmdbItem,CatalogState,now
from app.identity import normalized_identity,title_keys
from app.schemas import MovieCard
from app.dedup import deduplicate
from app.catalog_publish import publish

SIZE=int(os.getenv('STAGED_STRESS_ITEMS','0'))


@pytest.mark.skipif(not SIZE,reason='opt-in STAGED_STRESS_ITEMS; no network')
def test_streaming_scale(database):
    import resource
    factory=sessionmaker(database)
    for offset in range(0,SIZE,300):
        sources=[];titles=[];metadata=[]
        for i in range(offset,min(SIZE,offset+300)):
            for provider in ('kk','nc'):
                card=MovieCard(slug=provider+'-'+str(i),name='Fixture '+str(i),year=2025,type='single',tmdb_type='movie',tmdb_id=str(i+1))
                sources.append(dict(provider=provider,slug=card.slug,modified=now(),payload=card.model_dump(),
                    **normalized_identity(card),first_seen=now(),last_seen=now(),status='included' if provider=='kk' else 'pending',
                    present=True,dirty=True,tmdb_status='matched',tmdb_ref_type='movie',tmdb_ref_id=str(i+1),tmdb_ref_season=-1))
                titles.extend(dict(provider=provider,slug=card.slug,title=t) for t in title_keys(card))
            metadata.append(dict(media_type='movie',tmdb_id=str(i+1),season=-1,updated_at=now(),
                payload={'name':'TMDB '+str(i),'tmdb_type':'movie','tmdb_id':str(i+1),'year':2025,'type':'single'}))
        with factory() as db,db.begin():
            db.execute(SourceItem.__table__.insert(),sources)
            db.execute(SourceTitle.__table__.insert(),titles)
            db.execute(TmdbItem.__table__.insert(),metadata)
    with factory() as db,db.begin():
        db.add(CatalogState(key='staged_seed',generation='synthetic',stats={'legacy_complete':True}))
    assert deduplicate(factory)['duplicates']==SIZE
    assert publish(factory)['total']==SIZE
    assert publish(factory)['total']==SIZE
    print('Staging rows:',SIZE*2,'canonical cards:',SIZE,'peak RSS KiB:',resource.getrusage(resource.RUSAGE_SELF).ru_maxrss)
