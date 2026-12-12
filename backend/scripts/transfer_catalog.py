"""Merge missing Docker source metadata into an existing Cinevo Supabase catalog."""
import argparse
import getpass
import gzip
import logging
from pathlib import Path
import re
import sys
import warnings

from sqlalchemy import create_engine, func, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker

from app.db import CatalogEntry, CatalogState, SourceItem, engine, now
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
        print('Đã thêm' if write else 'Thiếu ở staging',provider,counts[provider],flush=True)
    return counts


def backup(conn, folder):
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / ('supabase-catalog-'+now().strftime('%Y%m%dT%H%M%S%fZ')+'.csv.gz')
    with gzip.open(path,'xb') as out, conn.connection.driver_connection.cursor() as cur:
        # Tagged JSON rows inside CSV. No account, session, library or provider cache tables.
        with cur.copy("""COPY (
            SELECT 'active',row_to_json(a) FROM catalog_state a WHERE a.key='active'
            UNION ALL SELECT 'catalog_entries',row_to_json(c) FROM catalog_entries c
                JOIN catalog_state a ON a.generation=c.generation AND a.key='active'
            UNION ALL SELECT 'source_items',row_to_json(s) FROM source_items s
            UNION ALL SELECT 'source_titles',row_to_json(t) FROM source_titles t
        ) TO STDOUT WITH (FORMAT CSV)""") as stream:
            for block in stream:
                out.write(block)
    print('Backup metadata:',path.name,flush=True)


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
        if apply:
            backup(conn,folder)
        added = missing(local,remote,write=apply)
        if not apply or not sum(added.values()):
            return (generation,before),added
        print('Đang lọc trùng và xuất bản...',flush=True)
        # The planner cannot auto-analyze these new rows before commit. In particular
        # the NC candidate population may have grown by an order of magnitude.
        conn.execute(text('ANALYZE source_items, source_titles'))
        deduplicate(remote,all=True)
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
        sys.exit('Không thể hoàn tất: '+type(error).__name__+'. Kiểm tra kết nối và chạy lại dry-run. Không gửi URI.')
