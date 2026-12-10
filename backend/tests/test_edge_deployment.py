import importlib.util
from pathlib import Path
from unittest.mock import MagicMock
import pytest
from sqlalchemy.orm import sessionmaker
from app.config import Settings
from app.db import CatalogState
from scripts import sync_edge


@pytest.mark.parametrize("scheme", ["postgres", "postgresql", "postgresql+psycopg"])
def test_supabase_urls_choose_installed_driver_without_rewriting_password(scheme):
    value = Settings(_env_file=None, database_url=scheme + "://postgres.project:p%40ss@pooler.test:5432/postgres?sslmode=require")
    assert value.database_url == "postgresql+psycopg://postgres.project:p%40ss@pooler.test:5432/postgres?sslmode=require"


def test_sqlite_test_urls_are_unchanged():
    assert Settings(_env_file=None, database_url="sqlite:///test.db").database_url == "sqlite:///test.db"


def test_heartbeat_cleanup_cannot_overwrite_a_newer_runner(database, monkeypatch):
    factory = sessionmaker(database)
    monkeypatch.setattr(sync_edge, "SessionLocal", factory)
    sync_edge.heartbeat("first", {"syncing": True, "phase": "matching"})
    sync_edge.heartbeat("second", {"syncing": True, "phase": "matching"})
    sync_edge.heartbeat("first", {"syncing": False}, finish=True)
    with factory() as db:
        assert db.get(CatalogState, "runner").stats["owner"] == "second"
        assert db.get(CatalogState, "runner").stats["syncing"] is True
    sync_edge.heartbeat("second", {"syncing": False}, finish=True)
    with factory() as db:
        assert db.get(CatalogState, "runner").stats["syncing"] is False


def test_heartbeat_cleanup_without_ownership_does_not_create_a_marker(database, monkeypatch):
    factory = sessionmaker(database)
    monkeypatch.setattr(sync_edge, "SessionLocal", factory)
    sync_edge.heartbeat("not-owner", {"syncing": False}, finish=True)
    with factory() as db:
        assert db.get(CatalogState, "runner") is None


def test_supabase_migration_revokes_browser_roles_and_never_adds_policies(monkeypatch):
    path = Path(__file__).parents[1] / "migrations/versions/0006_server_only_rls.py"
    spec = importlib.util.spec_from_file_location("edge_security_migration", path)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    bind = MagicMock()
    bind.dialect.name = "postgresql"
    bind.execute.return_value.scalars.return_value.all.return_value = ["anon", "authenticated"]
    monkeypatch.setattr(migration.op, "get_bind", lambda: bind)
    statements = []
    monkeypatch.setattr(migration.op, "execute", statements.append)
    migration.upgrade()
    for table in migration.TABLES:
        assert f'ALTER TABLE "{table}" ENABLE ROW LEVEL SECURITY' in statements
        for role in ["PUBLIC", '"anon"', '"authenticated"']:
            assert f'REVOKE ALL ON TABLE "{table}" FROM {role}' in statements
    assert not any("CREATE POLICY" in s for s in statements)
