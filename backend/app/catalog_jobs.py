"""One lock for every ingestion, matching, resolution and publication command."""
from contextlib import contextmanager
from sqlalchemy import text
from threading import Lock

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
    with engine.connect() as connection:
        acquired = connection.scalar(text('SELECT pg_try_advisory_lock(43918101)'))
        connection.commit()
        try:
            yield acquired
        finally:
            if acquired:
                connection.execute(text('SELECT pg_advisory_unlock(43918101)'))
                connection.commit()
