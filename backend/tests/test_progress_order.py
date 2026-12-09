from app.kkphim import normalize_detail


def test_late_or_duplicate_progress_does_not_overwrite(members, detail_payload):
    a, _, _ = members
    server = normalize_detail(detail_payload).episodes[0].id
    def send(version, position=None):
        payload = {"server": server, "episode_slug": "tap-1", "event_version": version}
        if position is not None:
            payload.update(position=position, duration=200)
        return a.post("/api/progress/phim-thu", json=payload)
    assert send(100, 198).json()["saved"] is True
    assert send(90, 10).json()["saved"] is False
    assert send(100, 40).json()["saved"] is False
    assert send(95).json()["saved"] is False
    row = a.get("/api/library/phim-thu").json()["progress"][0]
    assert row["position"] == 198 and row["completed"] is True and row["event_version"] == 100
    # A deliberate newer seek backwards is allowed; max(position) would be incorrect.
    assert send(101, 30).json()["saved"] is True
    row = a.get("/api/library/phim-thu").json()["progress"][0]
    assert row["position"] == 30 and row["completed"] is False
