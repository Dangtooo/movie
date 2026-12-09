import os
import uuid
from pathlib import Path
from copy import deepcopy

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text, event
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker

from app.config import settings
from app.db import get_db
from app.main import app
from app.kkphim import normalize_detail


@pytest.fixture(autouse=True)
def disable_network_catalog_refresh(monkeypatch):
    monkeypatch.setattr(settings, "catalog_autosync", False)


@pytest.fixture
def detail_payload():
    return {"status": True, "movie": {"_id": "test-source", "slug": "phim-thu", "name": "Phim thử",
        "poster_url": "a.jpg", "year": 2024, "content": "<p>Chào <b>bạn</b></p><script>alert(1)</script>"},
        "episodes": [{"server_name": name, "server_data": [
            {"slug": "tap-1", "name": "Tập đặc biệt", "link_m3u8": "https://cdn.test/one.m3u8", "link_embed": "https://embed.test/one"},
            {"slug": "full", "name": "Full", "link_m3u8": "https://cdn.test/two.m3u8"}
        ]} for name in ["Vietsub", "Thuyết minh"]]}


@pytest.fixture
def database(tmp_path, monkeypatch):
    admin = None
    schema = "test_" + uuid.uuid4().hex
    url = os.getenv("TEST_DATABASE_URL")
    if url:
        admin = create_engine(url)
        with admin.begin() as connection:
            connection.execute(text(f'CREATE SCHEMA "{schema}"'))
        url = make_url(url).update_query_dict({"options": f"-csearch_path={schema}"}).render_as_string(hide_password=False)
    else:
        url = "sqlite:///" + (tmp_path / "test.db").as_posix()
    monkeypatch.setattr(settings, "database_url", url)
    config = Config(str(Path(__file__).parents[1] / "alembic.ini"))
    command.upgrade(config, "head")
    engine = create_engine(url, connect_args={"check_same_thread": False} if url.startswith("sqlite") else {})
    if url.startswith("sqlite"):
        @event.listens_for(engine, "connect")
        def enforce_fk(connection, _):
            connection.execute("PRAGMA foreign_keys=ON")
    yield engine
    engine.dispose()
    if admin:
        with admin.begin() as connection:
            connection.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
        admin.dispose()


@pytest.fixture
def clients(database, detail_payload):
    factory = sessionmaker(database, expire_on_commit=False)
    def override_db():
        with factory() as db:
            yield db
    class FakeKK:
        async def detail(self, slug):
            payload = deepcopy(detail_payload)
            payload["movie"]["slug"] = slug
            return normalize_detail(payload)
    app.dependency_overrides[get_db] = override_db
    with TestClient(app) as first, TestClient(app) as second:
        app.state.kk = FakeKK()
        yield first, second, factory
    app.dependency_overrides.clear()


@pytest.fixture
def members(clients):
    first,second,factory=clients
    for index,client in enumerate((first,second)):
        response=client.post('/api/auth/register',json={'name':'Viewer '+str(index),'email':f'viewer-{index}@example.com','password':'Cinevo-fixture-2026!'})
        assert response.status_code==201
    return first,second,factory
