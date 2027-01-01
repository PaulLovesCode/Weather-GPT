import time
from types import SimpleNamespace

import pytest

import cache
import config
import geocoding
import http_client


def fake_response(payload):
    return SimpleNamespace(json=lambda: payload)


def retry_exhausted():
    return http_client.RetryExhausted(
        provider="open-meteo",
        operation="geocoding.search",
        kind="transport",
        attempts=4,
        last_status=None,
        detail="ConnectError",
    )


async def test_search_locations_preserves_provider_order():
    async def fake_get(url, **kwargs):
        return fake_response(
            {
                "results": [
                    {
                        "name": "London",
                        "latitude": 42.98,
                        "longitude": -81.23,
                        "country": "Canada",
                        "admin1": "Ontario",
                    },
                    {
                        "name": "London",
                        "latitude": 51.5,
                        "longitude": -0.12,
                        "country": "United Kingdom",
                        "admin1": "England",
                    },
                ]
            }
        )

    monkeypatch = pytest.MonkeyPatch()
    monkeypatch.setattr(geocoding.http_client, "get", fake_get)
    try:
        results = await geocoding.search_locations("London")
        assert [r["country"] for r in results] == ["Canada", "United Kingdom"]
        assert results[0]["name"] == "London"
    finally:
        monkeypatch.undo()


async def test_search_locations_caches_and_trims(monkeypatch):
    calls = []

    async def fake_get(url, **kwargs):
        calls.append(kwargs.get("params"))
        return fake_response(
            {
                "results": [
                    {
                        "name": "Paris",
                        "latitude": 48.85,
                        "longitude": 2.35,
                        "country": "France",
                    }
                ]
            }
        )

    monkeypatch.setattr(geocoding.http_client, "get", fake_get)
    first = await geocoding.search_locations("  Paris  ")
    second = await geocoding.search_locations("Paris")
    assert first == second
    assert len(calls) == 1
    assert calls[0]["name"] == "Paris"


async def test_get_coordinates_falls_back_to_part_before_comma(monkeypatch):
    seen = []

    async def fake_search(city):
        seen.append(city)
        if city == "London, UK":
            return []
        if city == "London":
            return [
                {
                    "name": "London",
                    "latitude": 51.5,
                    "longitude": -0.12,
                    "country": "United Kingdom",
                }
            ]
        return []

    monkeypatch.setattr(geocoding, "search_locations", fake_search)
    result = await geocoding.get_coordinates("London, UK")
    assert seen == ["London, UK", "London"]
    assert result["name"] == "London"


async def test_get_coordinates_uses_full_query_when_it_matches(monkeypatch):
    seen = []

    async def fake_search(city):
        seen.append(city)
        return [
            {
                "name": "Paris",
                "latitude": 33.66,
                "longitude": -95.56,
                "country": "United States",
                "admin1": "Texas",
            }
        ]

    monkeypatch.setattr(geocoding, "search_locations", fake_search)
    result = await geocoding.get_coordinates("Paris, Texas")
    assert seen == ["Paris, Texas"]
    assert result["admin1"] == "Texas"


async def test_search_locations_raises_when_provider_unavailable(monkeypatch):
    async def failing_get(url, **kwargs):
        raise retry_exhausted()

    monkeypatch.setattr(geocoding.http_client, "get", failing_get)
    with pytest.raises(geocoding.GeocodingUnavailable):
        await geocoding.search_locations("London")


async def test_search_locations_returns_stale_results_on_provider_failure(monkeypatch):
    monkeypatch.setattr(config, "GEOCODING_CACHE_TTL", 60)

    async def ok_get(url, **kwargs):
        return fake_response(
            {
                "results": [
                    {
                        "name": "Rome",
                        "latitude": 41.9,
                        "longitude": 12.5,
                        "country": "Italy",
                    }
                ]
            }
        )

    monkeypatch.setattr(geocoding.http_client, "get", ok_get)
    first = await geocoding.search_locations("Rome")

    cache_obj = cache.get_geocoding_cache()
    key = next(k for k in cache_obj._store if "rome" in k)
    cache_obj._store[key].stored_at = time.monotonic() - 120

    async def failing_get(url, **kwargs):
        raise retry_exhausted()

    monkeypatch.setattr(geocoding.http_client, "get", failing_get)
    stale = await geocoding.search_locations("Rome")
    assert stale == first


async def test_reverse_geocode_uses_nominatim_and_caches(monkeypatch):
    calls = 0

    async def fake_get(url, **kwargs):
        nonlocal calls
        calls += 1
        assert "nominatim" in url
        return fake_response(
            {
                "address": {
                    "city": "London",
                    "country": "United Kingdom",
                }
            }
        )

    monkeypatch.setattr(geocoding.http_client, "get", fake_get)
    first = await geocoding.reverse_geocode(51.5, -0.12)
    second = await geocoding.reverse_geocode(51.5, -0.12)
    assert first["name"] == "London"
    assert first["country"] == "United Kingdom"
    assert second == first
    assert calls == 1


async def test_reverse_geocode_falls_back_to_coordinates(monkeypatch):
    async def failing_get(url, **kwargs):
        raise retry_exhausted()

    monkeypatch.setattr(geocoding.http_client, "get", failing_get)
    result = await geocoding.reverse_geocode(12.34, 56.78)
    assert result["latitude"] == 12.34
    assert result["longitude"] == 56.78
    assert result["name"] == "Your location"
