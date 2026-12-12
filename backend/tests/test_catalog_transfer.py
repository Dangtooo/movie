import csv
import gzip
import psycopg
import pytest
from sqlalchemy import select, text
from sqlalchemy.orm import sessionmaker
from app.db import CatalogEntry, CatalogState, SourceItem, ViewerProfile, Movie, Favorite, now
from app.ingest import stage_cards
from app.schemas import MovieCard
from app.dedup import deduplicate
from app.source_publish import publish
from scripts import transfer_catalog as transfer


def test_destination():
    uri = 'postgresql://postgres.example:example@aws-0-region.pooler.supabase.com:5432/postgres'
    assert transfer.destination(uri).query['sslmode']=='require'
    for bad in (uri.replace('5432','6543'),uri+'?sslmode=disable',uri+'?host=other',
                uri.replace('supabase.com','supabase.com.example'),uri.replace('postgres.example','postgres')):
        with pytest.raises(transfer.Stop):
            transfer.destination(bad)


def seed(engine,primary,secondary):
    factory=sessionmaker(engine)
    with factory.begin() as db:
        for provider,items in [('kk',primary),('nc',secondary)]:
            stage_cards(db,provider,[MovieCard(slug=s,name=name,year=2024) for s,name in items],now())
    deduplicate(factory,all=True)
    publish(factory)


@pytest.fixture
def pair(database):
    if database.dialect.name!='postgresql':
        pytest.skip('PostgreSQL backup, advisory transaction and isolation')
    seed(database,[('shared','Cloud'),('cloud-only','Unique')],[('old-alias','New')])
    with sessionmaker(database).begin() as db:
        db.add(CatalogState(key='ingest:nc',generation='job',stats={'next_page':359}))
        db.add(ViewerProfile(id='viewer'))
        db.add(Movie(id=1,slug='shared',name='Cloud'))
        db.flush()
        db.add(Favorite(profile_id='viewer',movie_id=1))
    with database.begin() as src:
        transfer.prepare_scratch(src)
        with sessionmaker(src,join_transaction_mode='rollback_only').begin() as db:
            for provider,items in [('kk',[('shared','Old'),('new','New')]),
                                   ('nc',[('alias','New'),('supplement','Supplement')])]:
                stage_cards(db,provider,[MovieCard(slug=s,name=n,year=2024) for s,n in items],now())
        yield src,database


def test_transfer_repeat_and_preservation(pair,tmp_path):
    src,target=pair
    initial,added=transfer.merge(src,target)
    assert added=={'kk':1,'nc':2}
    assert transfer.merge(src,target)==(initial,added)
    final,inserted=transfer.merge(src,target,apply=True,expected=initial,folder=tmp_path)
    assert inserted==added and final==(initial[0],{'kk':3,'nc':1})
    assert transfer.merge(src,target,apply=True,folder=tmp_path)==(final,{'kk':0,'nc':0})
    with sessionmaker(target)() as db:
        assert db.get(SourceItem,('kk','shared')).payload['name']=='Cloud'
        assert db.get(SourceItem,('kk','cloud-only')).present
        assert db.get(CatalogState,'ingest:nc').stats=={'next_page':359}
        assert db.scalar(select(Favorite)).profile_id=='viewer'
        for slug in ['alias','old-alias']:
            alias=db.get(CatalogEntry,(initial[0],'nc',slug))
            assert alias.public_slug.startswith('film-') and not alias.included
        assert not db.get(CatalogState,'active').stats['complete']
    with gzip.open(next(tmp_path.glob('*.gz')),'rt') as backup:
        data=backup.read()
        assert 'catalog_entries' in data and 'viewer' not in data


def test_backup_interruption_is_not_marked_complete_and_retry_works(pair,tmp_path,monkeypatch):
    src,target=pair
    before=transfer.merge(src,target)
    original=psycopg.ServerCursor.fetchmany
    def cancel(cursor,size=None):
        if cursor.name=='backup_source_items':
            raise psycopg.errors.QueryCanceled('test cancellation')
        return original(cursor,size)
    with monkeypatch.context() as patch:
        patch.setattr(psycopg.ServerCursor,'fetchmany',cancel)
        with pytest.raises(psycopg.errors.QueryCanceled):
            transfer.merge(src,target,apply=True,folder=tmp_path)
    assert list(tmp_path.glob('*.partial')) and not list(tmp_path.glob('*.gz'))
    assert transfer.merge(src,target)==before
    monkeypatch.setattr(transfer,'BATCH',1)
    transfer.merge(src,target,apply=True,folder=tmp_path)
    with gzip.open(next(tmp_path.glob('*.gz')),'rt',encoding='utf8') as backup:
        names=[row[0] for row in csv.reader(backup)]
    assert names.count('source_items')==names.count('catalog_entries')==3
    assert names.count('active')==1 and names.count('source_titles')>=3


def test_failure_after_publication_rolls_back_everything(pair,tmp_path,monkeypatch):
    src,target=pair
    before=transfer.merge(src,target)
    def fail(factory):
        publish(factory)
        raise RuntimeError('interruption')
    monkeypatch.setattr(transfer,'publish',fail)
    with pytest.raises(RuntimeError,match='interruption'):
        transfer.merge(src,target,apply=True,folder=tmp_path)
    assert transfer.merge(src,target)==before
    with target.begin() as other:
        other.execute(text('SELECT pg_advisory_xact_lock(43918101)'))
        with pytest.raises(transfer.Stop,match='tác vụ'):
            transfer.merge(src,target,apply=True,folder=tmp_path)
