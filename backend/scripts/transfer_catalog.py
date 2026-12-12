"""Merge missing Docker source metadata into an existing Cinevo Supabase catalog."""
import argparse
import getpass
import csv
import gzip
import logging
from pathlib import Path
import re
import sys
import warnings

from sqlalchemy import create_engine, func, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker

from app.db import CatalogEntry, CatalogState, SourceItem, SourceTitle, engine, now
from app.dedup import deduplicate
from app.ingest import BATCH, stage_cards
from app.schemas import MovieCard
from app.source_publish import publish


class Stop(Exception):
    pass


def destination(raw):
    url = make_url(raw.strip())
    if (url.drivername not in ('postgres', 'postgresql', 'postgresql+psycopg') or
            not re.fullmatch(r'[a-z0-9-]+\.pooler\.supabase\.com', url.host or '') or
            url.port != 5432 or url.database != 'postgres' or not url.password or
            not re.fullmatch(r'postgres\.[a-z0-9]+', url.username or '') or
            set(url.query) - {'sslmode'} or url.query.get('sslmode', 'require') not in ('require','verify-full')):
        raise Stop('Cần Session pooler Supabase, postgres.PROJECT_REF, port 5432, TLS.')
    return url.set(drivername='postgresql+psycopg').update_query_dict({'sslmode':url.query.get('sslmode','require')})


def inventory(conn):
    active = conn.execute(select(CatalogState.generation, CatalogState.stats).where(CatalogState.key=='active')).one_or_none()
    if not active or active.stats.get('catalogMode') != 'sources':
        raise Stop('Chỉ hỗ trợ catalog sources đang hoạt động.')
    counts = dict(conn.execute(select(CatalogEntry.provider,func.count()).where(
        CatalogEntry.generation==active.generation,CatalogEntry.included).group_by(CatalogEntry.provider)).all())
    if not counts.get('kk') or sum(counts.values()) != active.stats.get('total'):
        raise Stop('Số phim chưa khớp active. Kiểm tra đợt publish trước.')
    return active.generation, counts


def missing(local, remote, *, write=False):
    # Freeze a single local snapshot. Transfer original source slugs, never public NC hashes.
    counts = {}
    stamp = now()
    for provider in ('kk','nc'):
        counts[provider] = 0
        query = select(SourceItem.slug,SourceItem.payload).where(
            SourceItem.provider==provider,SourceItem.present).order_by(SourceItem.slug)
        with local.execution_options(yield_per=BATCH).execute(query) as rows:
            for page,batch in enumerate(rows.partitions(BATCH),1):
                with remote.begin() as db:
                    known = set(db.scalars(select(SourceItem.slug).where(SourceItem.provider==provider,
                        SourceItem.slug.in_([r.slug for r in batch]))))
                    cards = [MovieCard(**{**r.payload,'slug':r.slug}) for r in batch if r.slug not in known]
                    counts[provider] += stage_cards(db,provider,cards,stamp,missing_only=True) if write else len(cards)
                if page%25==0:
                    print(provider,'đã kiểm tra',page*BATCH,'thiếu',counts[provider],flush=True)
        print('Đã chuẩn bị trên Docker' if write else 'Thiếu ở staging',provider,counts[provider],flush=True)
    return counts


def backup(conn, folder, scratch):
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / ('supabase-catalog-'+now().strftime('%Y%m%dT%H%M%S%fZ')+'.csv.gz')
    partial = path.with_suffix('.gz.partial')
    tables = {
        'active': "catalog_state x WHERE key='active'",
        'catalog_entries': "catalog_entries x WHERE generation=(SELECT generation FROM catalog_state WHERE key='active')",
        'source_items': 'source_items x',
        'source_titles': 'source_titles x',
    }
    print('Sao lưu theo lô. statement_timeout:',conn.scalar(text('SHOW statement_timeout')),flush=True)
    with gzip.open(partial,'xt',encoding='utf8',newline='',compresslevel=1) as out:
        writer = csv.writer(out,lineterminator='\n')
        for name, relation in tables.items():
            expected = conn.scalar(text('SELECT count(*) FROM '+relation))
            count = 0
            # A named cursor issues separate FETCH statements. Slow network transfer
            # no longer consumes a single COPY statement's entire time allowance.
            with conn.connection.driver_connection.cursor(name='backup_'+name) as cur:
                cur.execute('SELECT row_to_json(x)::text FROM '+relation)
                while batch := cur.fetchmany(BATCH):
                    writer.writerows((name,row[0]) for row in batch)
                    if name in ('source_items','source_titles'):
                        payload = '['+','.join(row[0] for row in batch)+']'
                        scratch.execute(text(f'INSERT INTO pg_temp.{name} SELECT * FROM '
                            f'json_populate_recordset(NULL::pg_temp.{name}, CAST(:rows AS json))'),{'rows':payload})
                    count += len(batch)
                    if count % (BATCH*20)==0:
                        print('Backup',name,count,'/',expected,flush=True)
            if count != expected:
                raise Stop('Sao lưu thiếu dòng. Chưa nhập.')
            print('Backup',name,count,'/',expected,flush=True)
    partial.replace(path)
    print('Backup metadata:',path.name,flush=True)


def prepare_scratch(scratch):
    # Separate connection; all writes shadow Docker's real catalog and disappear at commit.
    for name in ('source_items','source_titles'):
        scratch.execute(text(f'CREATE TEMP TABLE {name} (LIKE {name} INCLUDING INDEXES) ON COMMIT DROP'))
        if not scratch.scalar(text(f"SELECT to_regclass('{name}')=to_regclass('pg_temp.{name}')")):
            raise Stop('Không thể tạo bảng tạm an toàn.')


def copy_delta(scratch,conn,expected):
    # Only send final rows, not repeated rewrites of pending/duplicate/dirty states.
    # The live publisher detects missing cards even when the source row is clean.
    for provider in ('kk','nc'):
        total=0
        query=text("""SELECT s.* FROM pg_temp.source_items s
            LEFT JOIN pg_temp.original o USING(provider,slug)
            WHERE s.provider=:provider AND o.slug IS NULL ORDER BY s.slug""")
        with scratch.execute(query,{'provider':provider},execution_options={'yield_per':BATCH}) as result:
            for batch in result.mappings().partitions(BATCH):
                rows=[dict(row,dirty=False) for row in batch]
                conn.execute(SourceItem.__table__.insert(),rows)
                titles=scratch.execute(select(SourceTitle.__table__).where(SourceTitle.provider==provider,
                    SourceTitle.slug.in_([r['slug'] for r in rows]))).mappings().all()
                if titles:
                    conn.execute(SourceTitle.__table__.insert(),[dict(t) for t in titles])
                total+=len(rows)
                if total%(BATCH*20)==0:
                    print('Đã gửi',provider,total,flush=True)
        if total!=expected[provider]:
            raise Stop('Số dòng gửi không khớp. Hủy giao dịch.')
    changes=text("""SELECT s.slug,s.status,s.matched_to,s.match_method
        FROM pg_temp.source_items s JOIN pg_temp.original o USING(provider,slug)
        WHERE s.provider='nc' AND (s.status,s.matched_to,s.match_method)
        IS DISTINCT FROM (o.status,o.matched_to,o.match_method)""")
    with scratch.execute(changes,execution_options={'yield_per':BATCH}) as result:
        for batch in result.mappings().partitions(BATCH):
            conn.execute(text("""UPDATE source_items SET status=:status,matched_to=:matched_to,
                match_method=:match_method,dirty=true WHERE provider='nc' AND slug=:slug"""),
                [dict(row) for row in batch])


def plan_and_copy(local, conn, folder, scratch):
    prepare_scratch(scratch)
    backup(conn,folder,scratch)
    scratch.execute(text('ANALYZE pg_temp.source_items, pg_temp.source_titles'))
    scratch.execute(text("""CREATE TEMP TABLE original ON COMMIT DROP AS
        SELECT provider,slug,status,matched_to,match_method FROM pg_temp.source_items"""))
    factory=sessionmaker(scratch,expire_on_commit=False,join_transaction_mode='rollback_only')
    added=missing(local,factory,write=True)
    if sum(added.values()):
        print('Đang lọc trùng trên bảng tạm Docker...',flush=True)
        scratch.execute(text('ANALYZE pg_temp.source_items, pg_temp.source_titles'))
        deduplicate(factory,all=True)
        print('Đang gửi phần thiếu lên Supabase...',flush=True)
        copy_delta(scratch,conn,added)
    return added


def merge(local, target, *, apply=False, folder=None, expected=None):
    # Session commits join this outer transaction. Any failure rolls back staging,
    # title aliases, dedup and publication together, including a mid-publish abort.
    with target.begin() as conn:
        if not apply:
            conn.execute(text('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY'))
        elif not conn.scalar(text('SELECT pg_try_advisory_xact_lock(43918101)')):
            raise Stop('Đang có tác vụ catalog khác. Không nhập.')
        generation, before = inventory(conn)
        if expected and expected != (generation,before):
            raise Stop('Catalog đích đã thay đổi. Kiểm tra lại trước khi nhập.')
        print('Đích:',before,'MiB toàn DB:',conn.scalar(text('SELECT pg_database_size(current_database())/1048576')),flush=True)
        remote = sessionmaker(conn,expire_on_commit=False,join_transaction_mode='rollback_only')
        if not apply:
            return (generation,before),missing(local,remote)
        with local.engine.begin() as scratch:
            added=plan_and_copy(local,conn,folder,scratch)
        if not sum(added.values()):
            return (generation,before),added
        print('Đang xuất bản và kiểm tra. Chưa commit, không đóng cửa sổ.',flush=True)
        result = publish(remote)
        current, after = inventory(conn)
        collision = conn.scalar(select(CatalogEntry.public_slug).where(CatalogEntry.generation==generation)
            .group_by(CatalogEntry.public_slug).having(func.count()>1).limit(1))
        if (current!=generation or collision is not None or result.get('waitingForDedup') or
                sum(after.values())<sum(before.values()) or result.get('pending')!=0):
            raise Stop('Không đạt kiểm tra số lượng, alias hoặc lọc trùng. Hủy giao dịch.')
        return (current,after),added


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply',action='store_true')
    parser.add_argument('--local-port',type=int,default=15432)
    args = parser.parse_args()
    if not sys.stdin.isatty():
        raise Stop('Hãy chạy trực tiếp trong terminal riêng.')
    warnings.simplefilter('error',getpass.GetPassWarning)
    logging.getLogger('uvicorn.error').setLevel(logging.INFO)
    logging.getLogger('uvicorn.error').addHandler(logging.StreamHandler())
    url = destination(getpass.getpass('Supabase Session pooler URI (ẩn, không lưu): '))
    target = create_engine(url,hide_parameters=True,connect_args={'connect_timeout':15,'application_name':'cinevo-transfer'})
    source = create_engine(engine.url.set(host='127.0.0.1',port=args.local_port,query={}),hide_parameters=True)
    folder = Path(__file__).resolve().parents[2]/'backups'
    with source.begin() as local:
        local.execute(text('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY'))
        print('Docker:',inventory(local)[1], 'Dự án đích:',url.username[-5:])
        expected, added = merge(local,target)
        if not sum(added.values()) or not args.apply:
            print('Không ghi dữ liệu.')
            return
        if input('Kiểm tra dự án và dung lượng trống. Gõ IMPORT để sao lưu và nhập: ').strip()!='IMPORT':
            raise Stop('Đã hủy.')
        final, _ = merge(local,target,apply=True,folder=folder,expected=expected)
        with target.connect() as verify:
            if inventory(verify)!=final:
                raise Stop('Giao dịch đã commit nhưng số liệu đọc lại khác. Kiểm tra catalog.')
        print('Đã commit và đọc lại:',final[1],'Tổng:',sum(final[1].values()))


if __name__=='__main__':
    try:
        main()
    except Stop as error:
        sys.exit(str(error))
    except Exception as error:
        cause=getattr(error,'orig',error)
        if getattr(cause,'sqlstate',None)=='57014':
            sys.exit('Truy vấn bị hủy (57014). Không xác nhận hoàn tất. Kiểm tra dòng tiến độ cuối và chạy chế độ chỉ đọc.')
        sys.exit('Không thể hoàn tất: '+type(error).__name__+'. Kiểm tra kết nối và chạy lại dry-run. Không gửi URI.')
