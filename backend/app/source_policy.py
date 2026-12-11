"""Persistent source circuit breakers. No IP rotation, cookies, proxying or bypass."""
import asyncio
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from fastapi import HTTPException
from sqlalchemy import select
from .config import settings
from .db import CatalogState, now, insert_for


def utc(value):
    if isinstance(value, str):
        value = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if value is None:return None
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def retry_seconds(value, at):
    try:
        return max(0, float(value))
    except (ValueError, TypeError):
        try:
            return max(0, (utc(parsedate_to_datetime(value))-at).total_seconds())
        except (ValueError, TypeError, OverflowError):
            return 0


class SourceCooldown(HTTPException):
    def __init__(self, seconds):
        super().__init__(503, "Máy chủ nguồn đang chặn truy cập. Vui lòng thử lại sau hoặc chọn nguồn khác.",
                         headers={"Retry-After": str(max(1, int(seconds)))})


class SourceGuard:
    def __init__(self, factory, provider, config=settings, clock=now):
        self.factory, self.provider, self.config, self.clock = factory, provider, config, clock

    def state(self):
        with self.factory() as db:
            row = db.get(CatalogState, "source:"+self.provider)
            return dict(row.stats) if row else {}

    def _row(self, db):
        stmt = insert_for(db,CatalogState).values(key='source:'+self.provider,generation=self.provider,stats={},updated_at=self.clock())
        db.execute(stmt.on_conflict_do_nothing(index_elements=['key']))
        return db.scalar(select(CatalogState).where(CatalogState.key=='source:'+self.provider).with_for_update())

    def before(self):
        at = utc(self.clock())
        with self.factory() as db, db.begin():
            row = self._row(db)
            values = dict(row.stats)
            until = utc(values.get("cooldown_until"))
            if until and until > at:
                raise SourceCooldown((until-at).total_seconds())
            values.update(cooldown_until=None, requests_total=values.get("requests_total",0)+1)
            row.stats, row.updated_at = values, at

    def after(self, error=None):
        at = utc(self.clock())
        with self.factory() as db, db.begin():
            row = self._row(db)
            values = dict(row.stats)
            if error is None:
                values["consecutive_errors"] = 0
            else:
                failures = values.get("consecutive_errors",0)+1
                code = getattr(error,"upstream_status",getattr(error,"status_code",503))
                values.update(consecutive_errors=failures, last_error_status=code)
                if code in (403,429) or failures >= max(1,self.config.source_error_threshold):
                    wait = max(self.config.source_cooldown_seconds,
                        retry_seconds((getattr(error,"headers",None) or {}).get("Retry-After"),at))
                    values["cooldown_until"] = (at+timedelta(seconds=max(1,wait))).isoformat()
            row.stats, row.updated_at = values, at

    def attach(self, client):
        if hasattr(client,"http"):
            client.source_guard = self
            client.max_attempts = 1
            client.rate_interval = max(0.0, {'kk':self.config.kkphim_rate_seconds,'nc':self.config.nguonc_rate_seconds,
                                           'tmdb':self.config.tmdb_rate_seconds}[self.provider])

    async def call(self, client, operation):
        # Real clients guard each physical request, including metadata/JSON errors.
        if getattr(client,"source_guard",None) is self:
            client._guard_operation_depth=getattr(client,'_guard_operation_depth',0)+1
            try:
                result=await operation()
            except asyncio.CancelledError:
                raise
            except Exception as error:
                if not isinstance(error,SourceCooldown) and not hasattr(error,'upstream_status'):
                    await asyncio.to_thread(self.after,None if getattr(error,'status_code',None)==404 else error)
                raise
            else:
                await asyncio.to_thread(self.after)
                return result
            finally:
                client._guard_operation_depth-=1
        await asyncio.to_thread(self.before)
        try:
            result = await operation()
        except asyncio.CancelledError:
            raise
        except Exception as error:
            await asyncio.to_thread(self.after,None if getattr(error,'status_code',None)==404 else error)
            raise
        await asyncio.to_thread(self.after)
        return result
