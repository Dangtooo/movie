"""Durable scan checkpoints and atomic, verified incremental imports."""
from copy import deepcopy
from datetime import timedelta

from sqlalchemy import select, delete

from .db import CatalogCache, CatalogEntry, CatalogState, insert_for, now


class CheckpointMixin:
    def checkpoint(self):
        with self.factory() as db:
            row = db.get(CatalogState, 'sync')
            return {'generation': row.generation, **row.stats} if row else None

    @staticmethod
    def _save_job(db, generation, job, key='sync'):
        values = dict(key=key, generation=generation, updated_at=now(), stats=deepcopy(job))
        stmt = insert_for(db, CatalogState).values(**values)
        db.execute(stmt.on_conflict_do_update(index_elements=['key'], set_={k:v for k,v in values.items() if k!='key'}))

    def save_job(self, generation, job):
        with self.factory() as db, db.begin():
            self._save_job(db, generation, job)

    def cache_get(self, generation, provider, key, input_modified=None):
        with self.factory() as db:
            row = db.get(CatalogCache, (generation, provider, key))
            if row:
                return row.payload
            if input_modified is not None:
                row = db.scalar(select(CatalogCache).where(CatalogCache.provider==provider, CatalogCache.cache_key==key)
                                .order_by(CatalogCache.updated_at.desc()).limit(1))
                if row and row.payload.get('input_modified') == input_modified:
                    return row.payload
            return None

    def cache_put(self, generation, provider, key, payload):
        with self.factory() as db, db.begin():
            values = dict(generation=generation, provider=provider, cache_key=key, payload=payload, updated_at=now())
            stmt = insert_for(db, CatalogCache).values(**values)
            db.execute(stmt.on_conflict_do_update(index_elements=['generation','provider','cache_key'],
                                                 set_={'payload': payload, 'updated_at': values['updated_at']}))

    def cached_pages(self, generation, provider):
        with self.factory() as db:
            rows = db.scalars(select(CatalogCache).where(CatalogCache.generation==generation,
                                                       CatalogCache.provider==provider,
                                                       CatalogCache.cache_key.startswith('page:'))).all()
            return {int(row.cache_key.split(':')[1]):row.payload for row in rows}

    def active_rows(self, provider=None):
        with self.factory() as db:
            state = db.get(CatalogState, 'active')
            if not state:
                return []
            query = select(CatalogEntry).where(CatalogEntry.generation==state.generation)
            if provider:
                query = query.where(CatalogEntry.provider==provider)
            return [{column.name:getattr(row,column.name) for column in CatalogEntry.__table__.columns}
                    for row in db.scalars(query).all()]

    def apply_batch(self, generation, entries, job, checkpoint_key='sync'):
        """Rows, actual counts, and the resume cursor commit together, never independently."""
        with self.factory() as db, db.begin():
            active = db.scalar(select(CatalogState).where(CatalogState.key=='active').with_for_update())
            if not active or active.generation != generation:
                raise RuntimeError('Import generation is not active')
            stats = deepcopy(active.stats)
            categories = {tag['slug']:tag for tag in stats.get('categories',[])}
            countries = {tag['slug']:tag for tag in stats.get('countries',[])}
            for values in entries:
                previous = db.get(CatalogEntry, (generation,values['provider'],values['source_slug']))
                old_included = bool(previous and previous.included)
                old_status = previous.payload.get('_import_status') if previous else None
                stats['total'] += int(values['included']) - int(old_included)
                stats['added'] += int(values['included']) - int(old_included)
                if stats.get('metadataOnly'):
                    old_partial=bool(previous and previous.included and (previous.payload.get('_index_partial') or previous.payload.get('_index_unclassified')))
                    new_partial=bool(values['included'] and (values['payload'].get('_index_partial') or values['payload'].get('_index_unclassified')))
                    stats['unclassified']=max(0,stats.get('unclassified',0)+int(new_partial)-int(old_partial))
                for field,label in [('duplicates','duplicate'),('unavailable','unavailable')]:
                    stats[field] = stats.get(field,0) + int(values['payload'].get('_import_status')==label) - int(old_status==label)
                stmt = insert_for(db, CatalogEntry).values(**values)
                db.execute(stmt.on_conflict_do_update(index_elements=['generation','provider','source_slug'],
                            set_={k:v for k,v in values.items() if k not in ('generation','provider','source_slug')}))
                if values['included']:
                    for tag in values['payload'].get('category',[]):
                        categories.setdefault(tag['slug'],tag)
                    for tag in values['payload'].get('country',[]):
                        countries.setdefault(tag['slug'],tag)
            stats.update(categories=list(categories.values()),countries=list(countries.values()),complete=False,
                         processedPages=job.get('nc_next',1)-1,pendingPages=len(job.get('pending_pages',[])))
            active.stats = stats
            # updated_at is the last successful import batch; unfinished jobs take precedence over age.
            active.updated_at = now()
            self._save_job(db,generation,job,key=checkpoint_key)
            return stats

    def finish_job(self, generation, job, checkpoint_key='sync', cleanup_cache=True):
        with self.factory() as db, db.begin():
            active = db.scalar(select(CatalogState).where(CatalogState.key=='active').with_for_update())
            if not active or active.generation!=generation:
                raise RuntimeError('Import generation is not active')
            stats = {**active.stats,'complete':True,'pendingPages':0}
            active.stats,active.updated_at = stats,now()
            self._save_job(db,generation,{**job,'done':True,'phase':'complete'},key=checkpoint_key)
            if cleanup_cache:
                db.execute(delete(CatalogCache).where(CatalogCache.generation!=generation,
                                                      CatalogCache.generation!='movie-info-v1',
                                                      CatalogCache.updated_at<now()-timedelta(days=2)))
            return stats
