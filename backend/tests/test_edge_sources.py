"""The private Worker adapter must reuse, not reimplement, native metadata and input rules."""
from copy import deepcopy
import httpx
from fastapi.testclient import TestClient
from app.edge_sources import create_source_app
from app.kkphim import normalize_detail


def private_client(handler):
    return TestClient(create_source_app(httpx.MockTransport(handler)))


def test_source_detail_uses_exact_native_normalizer(detail_payload):
    client = private_client(lambda r: httpx.Response(200, json=detail_payload))
    result = client.post("/internal", json={"operation": "detail", "slug": "phim-thu", "provider": "kk"})
    assert result.status_code == 200
    assert result.json() == normalize_detail(detail_payload).model_dump()


def test_source_fold_and_discovery_without_key():
    client = private_client(lambda r: (_ for _ in ()).throw(AssertionError("network not expected")))
    assert client.post("/internal", json={"operation": "fold", "params": {"keyword": "Kẻ Tạo Mưa (Phần 2)"}}).json() == {"value": "ke tao mua phan 2"}
    assert client.post("/internal", json={"operation": "discovery"}).json() == {
        "configured": False, "trending": [], "popular": [], "top_rated": []}


def test_shared_credentials_normalize_without_returning_password():
    client = private_client(lambda r: None)
    result = client.post("/internal", json={"operation": "credentials", "signup": True,
        "params": {"name": " Người   xem ", "email": " TEST@Example.com ", "password": "Cinevo-test-secret"}})
    assert result.json() == {"email": "test@example.com", "name": "Người xem"}
    assert "Cinevo-test-secret" not in result.text


def test_invalid_credentials_never_reflect_secrets():
    client = private_client(lambda r: None)
    for params in [
        {"email": "not email", "password": "never-echo-this", "name": "Tester"},
        {"email": "test@example.com", "password": ["never-echo-this"], "name": "Tester"},
        {"email": "test@example.com", "password": "never-echo-this", "name": "Tester", "admin": True},
    ]:
        result = client.post("/internal", json={"operation": "credentials", "signup": True, "params": params})
        assert result.status_code == 422
        assert "never-echo-this" not in result.text


def test_shared_progress_validation_and_iframe_null():
    client = private_client(lambda r: None)
    body = {"server": "server", "episode_slug": "1", "event_version": 9, "position": None}
    result = client.post("/internal", json={"operation": "progress_input", "params": body})
    assert result.json() == {**body, "duration": None}
    for extra in [{"position": -1}, {"event_version": 9007199254740992}, {"unexpected": True}]:
        assert client.post("/internal", json={"operation": "progress_input", "params": {**body, **extra}}).status_code == 422


def test_transient_error_and_retry_after_remain_intact():
    client = private_client(lambda r: httpx.Response(429, headers={"Retry-After": "57"}))
    response = client.post("/internal", json={"operation": "listing"})
    assert response.status_code == 503
    assert response.headers["Retry-After"] == "57"
    assert response.headers['X-Cinevo-Upstream-Status']=='429'
    assert response.headers['X-Cinevo-Upstream-Reason']=='http'


def test_private_diagnostics_distinguish_transport_and_invalid_response_without_echoing_details():
    def network(request):raise httpx.ConnectError('never-echo-private-network-details')
    response=private_client(network).post('/internal',json={'operation':'detail','slug':'phim-thu','provider':'kk'})
    assert response.status_code==503
    assert response.headers['X-Cinevo-Upstream-Reason']=='transport'
    assert 'never-echo' not in response.text
    response=private_client(lambda r:httpx.Response(200,text='<html>not metadata</html>')).post('/internal',json={'operation':'detail','slug':'phim-thu','provider':'kk'})
    assert response.status_code==503
    assert response.headers['X-Cinevo-Upstream-Reason']=='invalid_response'
    assert '<html>' not in response.text


def test_primary_outage_does_not_fall_back():
    calls = []
    def handler(request):
        calls.append(str(request.url.host))
        return httpx.Response(503)
    client = private_client(handler)
    assert client.post("/internal", json={"operation": "detail", "slug": "phim-thu"}).status_code == 503
    assert set(calls) == {"phimapi.com"}


def test_404_falls_back_with_existing_nc_server_ids():
    from app.nguonc import detail
    payload = {"movie": {"slug": "phim-thu", "name": "Phim thử", "original_name": "Test", "year": "2026",
        "episodes": [{"server_name": "Vietsub", "items": [{"slug": "1", "name": "Tập 1", "m3u8": "https://cdn.test/a.m3u8"}]}]}}
    client = private_client(lambda r: httpx.Response(404) if r.url.host == "phimapi.com" else httpx.Response(200, json=payload))
    response = client.post("/internal", json={"operation": "detail", "slug": "phim-thu"})
    assert response.status_code == 200
    assert response.json() == detail(payload).model_dump()
