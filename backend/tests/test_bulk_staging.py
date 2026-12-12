"""Remote-DB regressions: bounded SQL batches, atomic checkpoints, partial-seed resume."""
from copy import deepcopy
from datetime import datetime,timezone,timedelta
import pytest
from sqlalchemy import event,select,func
from sqlalchemy.orm import sessionmaker
from app.db import SourceItem,SourceTitle,CatalogState
from app.schemas import MovieCard,MovieDetail,MovieList,Pagination
from app.catalog import CatalogStore
from app.catalog_sync import entry
from app.ingest import stage_card,stage_cards,seed_legacy,commit_page

T=datetime(2026,1,20,tzinfo=timezone.utc)
def card(slug,**extra):
    return MovieCard(slug=slug,name=extra.pop('name',slug),modified_at=extra.pop('modified_at',T.isoformat()),**extra)


def test_bulk_page_equivalent_to_single_record_updates(database):
    factory=sessionmaker(database)
    initial=[card('same'),card('changed'),card('restore'),card('unknown',modified_at='')]
    with factory() as db,db.begin():
        for m in initial:
            stage_card(db,'nc',m,T)
            r=db.get(SourceItem,('nc',m.slug));r.dirty=False;r.status='duplicate';r.matched_to='kk'
            r.tmdb_status='matched';r.detail_attempted_at=T
        db.get(SourceItem,('nc','restore')).present=False
    movies=[card('same',name='must not overwrite same modified'),card('changed',name='New / Alias',modified_at=(T+timedelta(days=1)).isoformat()),
        card('restore'),card('unknown',name='Changed without timestamp',modified_at=''),
        MovieDetail(**card('new').model_dump(),episodes=[],content='not staging content')]
    with factory() as db,db.begin():
        nested=db.begin_nested()
        expected_changed=sum(stage_card(db,'nc',m,T+timedelta(days=1)) for m in movies)
        expected=[dict(r) for r in db.execute(select(SourceItem.__table__).order_by(SourceItem.slug)).mappings()]
        expected_titles=db.execute(select(SourceTitle.title).order_by(SourceTitle.slug,SourceTitle.title)).all()
        nested.rollback();db.expire_all()
        assert stage_cards(db,'nc',movies,T+timedelta(days=1))==expected_changed
        actual=[dict(r) for r in db.execute(select(SourceItem.__table__).order_by(SourceItem.slug)).mappings()]
        assert actual==expected
        assert db.execute(select(SourceTitle.title).order_by(SourceTitle.slug,SourceTitle.title)).all()==expected_titles


def test_three_hundred_inserts_use_constant_sql_not_per_record(database):
    factory=sessionmaker(database);calls=[]
    def record(*args):calls.append(args[2])
    event.listen(database,'before_cursor_execute',record)
    try:
        with factory() as db,db.begin():
            assert stage_cards(db,'kk',[card(f'row-{i}') for i in range(300)],T)==300
    finally:event.remove(database,'before_cursor_execute',record)
    assert len(calls)<=6 # lookup, bulk upsert, title replacement, batched title insert
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(SourceItem))==300
        assert db.scalar(select(func.count()).select_from(SourceTitle))==300


def test_seed_resumes_cursor_and_preserves_preexisting_partial_staging(database,monkeypatch,caplog):
    import app.ingest as ingest
    monkeypatch.setattr(ingest,'BATCH',3)
    factory=sessionmaker(database);store=CatalogStore(factory)
    rows=[entry(card(f'kk-{i:02}'),'kk','legacy') for i in range(8)]
    nc=entry(card('nc-hidden'),'nc','legacy',False,'unlisted');rows.append(nc)
    store.publish(rows,{'complete':True,'total':8,'added':0},'legacy')
    with factory() as db,db.begin():stage_card(db,'kk',card('kk-00',name='Previously saved staging wins'),T)
    def stop(values):
        if values['completed']==3:raise RuntimeError('test interrupt after commit')
    with pytest.raises(RuntimeError):seed_legacy(factory,stop)
    with factory() as db:
        assert db.get(CatalogState,'staged_seed') is None
        assert db.get(CatalogState,'seed:progress').stats['cursors']['kk']=='kk-02'
        assert db.scalar(select(func.count()).select_from(SourceItem))==3
    observed=[]
    with caplog.at_level('INFO',logger='uvicorn.error'):seed_legacy(factory,lambda v:observed.append(deepcopy(v)))
    assert observed[0]['completed']==3
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(SourceItem))==9
        assert db.get(SourceItem,('kk','kk-00')).payload['name']=='Previously saved staging wins'
        assert db.get(SourceItem,('nc','nc-hidden')).present is False
        assert db.get(CatalogState,'seed:progress').stats['done'] is True
        assert db.get(CatalogState,'staged_seed').stats['done'] is True
        assert db.get(CatalogState,'active').generation=='legacy'
        assert db.get(CatalogState,'ingest:kk') is None # seed is not a fake live backfill
    assert 'Seed checkpoint provider=nc' in caplog.text
    seed_legacy(factory) # idempotent completed seed


def test_missing_only_bulk_never_overwrites_newer_staging(database):
    factory=sessionmaker(database)
    with factory() as db,db.begin():
        stage_card(db,'nc',card('existing',name='Keep me'),T)
        assert stage_cards(db,'nc',[card('existing',name='Do not copy'),card('fresh')],T,missing_only=True)==1
    with factory() as db:
        assert db.get(SourceItem,('nc','existing')).payload['name']=='Keep me'
        assert db.scalar(select(func.count()).select_from(SourceTitle))==2


def test_bulk_page_rolls_back_source_rows_titles_and_checkpoint_together(database):
    factory=sessionmaker(database)
    def fail(connection,cursor,statement,*args):
        if statement.startswith('INSERT INTO source_titles'):raise RuntimeError('simulated DB write failure')
    event.listen(database,'before_cursor_execute',fail)
    try:
        with pytest.raises(RuntimeError):commit_page(factory,'kk',MovieList(items=[card('fail')],pagination=Pagination()),
            {'run_id':'test','phase':'backfill','next_page':2},T)
    finally:event.remove(database,'before_cursor_execute',fail)
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(SourceItem))==0
        assert db.scalar(select(func.count()).select_from(SourceTitle))==0
        assert db.get(CatalogState,'ingest:kk') is None
