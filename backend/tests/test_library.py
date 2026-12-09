from sqlalchemy import select, func, inspect
from app.db import Favorite, WatchProgress, ViewerProfile
from app.kkphim import normalize_detail


def body(detail_payload, server=0, **extra):
    return {"server": normalize_detail(detail_payload).episodes[server].id, "episode_slug": "tap-1", **extra}


def test_migration_constraints(database):
    tables = inspect(database)
    assert set(tables.get_table_names()) >= {"viewer_profiles", "movies", "favorites", "watch_progress", "alembic_version"}
    assert any(i["name"] == "ix_continue" for i in tables.get_indexes("watch_progress"))
    assert len(tables.get_foreign_keys("watch_progress")) == 2
    assert any(c["name"] == "uq_progress" for c in tables.get_unique_constraints("watch_progress"))


def test_favorites_idempotent_and_isolated(members):
    a, b, factory = members
    assert a.put("/api/favorites/phim-thu").status_code == 200
    cookie = a.cookies["cinevo_session"]
    assert a.put("/api/favorites/phim-thu").status_code == 200
    assert len(a.get("/api/favorites").json()["items"]) == 1
    assert b.get("/api/favorites").json()["items"] == []
    assert b.cookies["cinevo_session"] != cookie
    assert b.get("/api/library/phim-thu").json() == {"favorite": False, "progress": []}
    assert b.delete("/api/favorites/phim-thu").status_code == 200
    assert a.get("/api/library/phim-thu").json()["favorite"] is True
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(Favorite)) == 1
    assert a.delete("/api/favorites/phim-thu").status_code == 200
    assert a.get("/api/favorites").json()["items"] == []


def test_progress_upsert_and_server_identity(members, detail_payload):
    a, b, factory = members
    for position in (10, 25, 45):
        assert a.post("/api/progress/phim-thu", json=body(detail_payload, position=position, duration=200)).status_code == 200
    progress = a.get("/api/library/phim-thu").json()["progress"]
    assert len(progress) == 1 and progress[0]["position"] == 45
    assert progress[0]["episode_name"] == "Tập đặc biệt"
    assert a.post("/api/progress/phim-thu", json=body(detail_payload, server=1, position=12, duration=200)).status_code == 200
    rows = a.get("/api/library/phim-thu").json()["progress"]
    assert len(rows) == 2
    assert len(a.get("/api/continue").json()["items"]) == 1
    assert a.get("/api/continue").json()["items"][0]["progress"]["server"] == body(detail_payload, 1)["server"]
    assert b.get("/api/continue").json()["items"] == []
    assert b.get("/api/library/phim-thu").json()["progress"] == []
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(WatchProgress)) == 2


def test_iframe_does_not_invent_time(members, detail_payload):
    a, _, _ = members
    assert a.post("/api/progress/phim-thu", json=body(detail_payload)).status_code == 200
    p = a.get("/api/library/phim-thu").json()["progress"][0]
    assert p["position"] == p["duration"] == 0
    a.post("/api/progress/phim-thu", json=body(detail_payload, position=37, duration=200))
    a.post("/api/progress/phim-thu", json=body(detail_payload))
    p = a.get("/api/library/phim-thu").json()["progress"][0]
    assert p["position"] == 37 and p["duration"] == 200


def test_completed_and_latest_unfinished(members, detail_payload):
    a, _, _ = members
    a.post("/api/progress/phim-thu", json=body(detail_payload, position=20, duration=100))
    a.post("/api/progress/phim-thu", json=body(detail_payload, server=1, position=99, duration=100))
    items = a.get("/api/continue").json()["items"]
    assert len(items) == 1 and items[0]["progress"]["server"] == body(detail_payload)["server"]
    a.post("/api/progress/phim-thu", json=body(detail_payload, position=100, duration=100))
    assert a.get("/api/continue").json()["items"] == []


def test_invalid_progress_cannot_write(members, detail_payload):
    a, _, _ = members
    assert a.post("/api/progress/phim-thu", json=body(detail_payload, position=-5)).status_code == 422
    assert a.post("/api/progress/phim-thu", json={"server": "wrong", "episode_slug": "tap-1"}).status_code == 422
    assert a.post("/api/progress/phim-thu", json=body(detail_payload, profile_id="someone-else")).status_code == 422
    assert a.get("/api/continue").json()["items"] == []


def test_cookie_and_persistence(members, detail_payload):
    a, _, factory = members
    response = a.get("/api/viewer")
    assert response.json() == {"guest": False}
    assert a.cookies.get("cinevo_session")
    a.put("/api/favorites/phim-thu")
    with factory() as fresh_session:
        assert fresh_session.scalar(select(func.count()).select_from(Favorite)) == 1
    a.cookies.set("viewer", "not-an-existing-cookie")
    assert len(a.get("/api/favorites").json()["items"]) == 1
    a.cookies.set("cinevo_session", "invalid-session")
    assert a.get("/api/favorites").status_code == 401


def test_cross_origin_write_rejected(members):
    a, _, _ = members
    assert a.put("/api/favorites/phim-thu", headers={"Origin": "https://evil.test"}).status_code == 403
