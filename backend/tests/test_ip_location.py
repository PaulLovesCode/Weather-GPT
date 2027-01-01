from types import SimpleNamespace

import httpx
import pytest

import config
import geocoding
import main


def fake_response(payload):
    return SimpleNamespace(json=lambda: payload)


def ipwho_payload():
    return {
        "success": True,
        "city": "Kolkata",
        "region": "West Bengal",
        "country": "India",
        "latitude": 22.5726,
        "longitude": 88.3639,
    }


async def test_locate_by_ip_uses_public_client_ip_in_url(monkeypatch):
    urls = []

    async def fake_get(url, **kwargs):
        urls.append(url)
        return fake_response(ipwho_payload())

    monkeypatch.setattr(geocoding.http_client, "get", fake_get)
    result = await geocoding.locate_by_ip("8.8.8.8")
    assert urls == ["https://ipwho.is/8.8.8.8"]
    assert result["name"] == "Kolkata"
    assert result["latitude"] == 22.5726
    assert result["longitude"] == 88.3639
    assert result["country"] == "India"
    assert result["admin1"] == "West Bengal"
    assert result["approximate"] is True


@pytest.mark.parametrize(
    "ip",
    ["127.0.0.1", "10.0.0.5", "192.168.1.20", "::1", "not-an-ip", "", None],
)
async def test_locate_by_ip_uses_server_egress_for_private_or_invalid_ip(
    monkeypatch, ip
):
    urls = []

    async def fake_get(url, **kwargs):
        urls.append(url)
        return fake_response(ipwho_payload())

    monkeypatch.setattr(geocoding.http_client, "get", fake_get)
    result = await geocoding.locate_by_ip(ip)
    assert urls == ["https://ipwho.is/"]
    assert result["name"] == "Kolkata"


async def test_locate_by_ip_caches_results(monkeypatch):
    calls = 0

    async def fake_get(url, **kwargs):
        nonlocal calls
        calls += 1
        return fake_response(ipwho_payload())

    monkeypatch.setattr(geocoding.http_client, "get", fake_get)
    first = await geocoding.locate_by_ip("8.8.8.8")
    second = await geocoding.locate_by_ip("8.8.8.8")
    assert first == second
    assert calls == 1


async def test_locate_by_ip_rejects_provider_failure_response(monkeypatch):
    async def fake_get(url, **kwargs):
        return fake_response({"success": False, "message": "invalid ip"})

    monkeypatch.setattr(geocoding.http_client, "get", fake_get)
    with pytest.raises(geocoding.IPGeolocationUnavailable):
        await geocoding.locate_by_ip("8.8.8.8")


async def test_locate_by_ip_raises_on_transport_failure(monkeypatch):
    async def failing_get(url, **kwargs):
        raise geocoding.http_client.RetryExhausted(
            provider="ipwho",
            operation="ip_locate",
            kind="transport",
            attempts=4,
            last_status=None,
            detail="ConnectError",
        )

    monkeypatch.setattr(geocoding.http_client, "get", failing_get)
    with pytest.raises(geocoding.IPGeolocationUnavailable):
        await geocoding.locate_by_ip("8.8.8.8")


async def test_locate_by_ip_rejects_out_of_range_coordinates(monkeypatch):
    async def fake_get(url, **kwargs):
        return fake_response(
            {
                "success": True,
                "city": "Bad",
                "latitude": 999,
                "longitude": 0,
            }
        )

    monkeypatch.setattr(geocoding.http_client, "get", fake_get)
    with pytest.raises(geocoding.IPGeolocationUnavailable):
        await geocoding.locate_by_ip("8.8.8.8")


def make_client():
    transport = httpx.ASGITransport(app=main.app, raise_app_exceptions=False)
    return httpx.AsyncClient(transport=transport, base_url="http://testserver")


async def test_ip_location_endpoint_success(monkeypatch):
    async def fake_locate(ip):
        assert ip == "127.0.0.1"
        return {
            "name": "Kolkata",
            "latitude": 22.57,
            "longitude": 88.36,
            "country": "India",
            "admin1": "West Bengal",
            "approximate": True,
        }

    monkeypatch.setattr(main, "locate_by_ip", fake_locate)
    async with make_client() as client:
        res = await client.get("/api/location/ip")
        assert res.status_code == 200
        body = res.json()
        assert body["name"] == "Kolkata"
        assert body["approximate"] is True


async def test_ip_location_endpoint_failure_is_503(monkeypatch):
    async def failing_locate(ip):
        raise geocoding.IPGeolocationUnavailable("provider down")

    monkeypatch.setattr(main, "locate_by_ip", failing_locate)
    async with make_client() as client:
        res = await client.get("/api/location/ip")
        assert res.status_code == 503
        assert res.json()["error"]["code"] == "IP_LOCATION_UNAVAILABLE"
