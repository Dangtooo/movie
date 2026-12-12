"""One lock for every ingestion, matching, resolution and publication command."""
from contextlib import contextmanager
from sqlalchemy import text
from threading import Lock
import logging

_local_lock = Lock()


@contextmanager
def catalog_lock(factory):
    engine = factory.kw['bind']
    if engine.dialect.name != 'postgresql':
        acquired = _local_lock.acquire(blocking=False)
        try:
            yield acquired
        finally:
            if acquired:_local_lock.release()
        return
    host=engine.url.host or ''
    if host.endswith('.pooler.supabase.com') and engine.url.port==6543:
        message='Catalog locking requires Supabase Session pooler port 5432, not transaction pooler 6543. No import started.'
        logging.getLogger(__name__).error(message)
        raise RuntimeError(message)
    with engine.connect() as connection:
        connection.execute(text("SET application_name='cinevo-catalog-lock'"))
        acquired = connection.scalar(text('SELECT pg_try_advisory_lock(43918101)'))
        connection.commit()
        try:
            yield acquired
        finally:
            if acquired:
                connection.execute(text('SELECT pg_advisory_unlock(43918101)'))
                connection.commit()
