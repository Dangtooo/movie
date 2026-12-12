"""Do not treat skipped catalog imports as successful refreshes."""
import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock,Mock
import pytest
from sqlalchemy.engine import make_url
from app.catalog_jobs import catalog_lock

def test_supabase_transaction_pooler_rejected_without_exposing_credentials(caplog):
    engine=SimpleNamespace(dialect=SimpleNamespace(name='postgresql'),
        url=make_url('postgresql+psycopg://test:private-fixture-password@aws-0-test.pooler.supabase.com:6543/postgres'),
        connect=Mock(side_effect=AssertionError('must not connect')))
    with pytest.raises(RuntimeError,match='5432'):
        with catalog_lock(SimpleNamespace(kw={'bind':engine})):pass
    assert 'private-fixture-password' not in caplog.text
    engine.connect.assert_not_called()

def test_cli_busy_lock_exits_unsuccessfully_without_importing_or_clearing_state(monkeypatch):
    import scripts.sync_edge as runner
    clients=[SimpleNamespace(close=AsyncMock()),SimpleNamespace(close=AsyncMock())]
    monkeypatch.setattr(runner,'KKPhimClient',lambda *a:clients[0])
    monkeypatch.setattr(runner,'NguonCClient',lambda *a:clients[1])
    monkeypatch.setattr(runner,'SessionLocal',None)
    monkeypatch.setattr(runner,'heartbeat',lambda *a:None)
    monkeypatch.setattr(runner,'engine',SimpleNamespace(dispose=lambda:None))
    skipped=AsyncMock(return_value=None);monkeypatch.setattr(runner,'sync_once',skipped)
    with pytest.raises(SystemExit,match='No import was performed'):asyncio.run(runner.run())
    skipped.assert_awaited_once()
    for client in clients:client.close.assert_awaited_once()
