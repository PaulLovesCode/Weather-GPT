import asyncio
import time

import pytest

import cache
import config
import http_client
import weather
from cache import ProviderUnavailable


def sample_payload():
    return {
        "latitude": 51.5,
        "longitude": -0.12,
        "current": {
            "time": "2026-01-01T12:00",
            "temperature_2m": 4.2,
            "relative_humidity_2m": 82,
            "apparent_temperature": 1.8,
            "precipitation": 0.4,
            "weather_code": 61,
            "wind_speed_10m": 18.5,
            "wind_direction_10m": 225,
        },
        "daily": {
            "time": ["2026-01-01", "2026-01-02"],
            "weather_code": [61, 0],
            "temperature_2m_max": [6.0, 8.0],
            "temperature_2m_min": [1.0, 2.0],
            "precipitation_sum": [2.4, 0.0],
            "precipitation_probability_max": [80, 5],
            "wind_speed_10m_max": [24.0, 12.0],
        },
        "hourly": {
            "time": [
                "2026-01-01T12:00",
                "2026-01-01T13:00",
                "2026-01-01T14:00",
            ],
            "temperature_2m": [4.2, 4.8, 5.1],
            "precipitation_probability": [30, 55, 70],
            "weather_code": [61, 63, 63],
            "wind_speed_10m": [18.5, 19.0, 20.0],
        },
    }


def test_weather_description_covers_common_wmo_codes():
    assert weather.get_weather_description(0) == "Clear sky"
    assert weather.get_weather_description(61) == "Slight rain"
    assert weather.get_weather_description(56) == "Light freezing drizzle"
    assert weather.get_weather_description(57) == "Heavy freezing drizzle"
    assert weather.get_weather_description(66) == "Light freezing rain"
    assert weather.get_weather_description(67) == "Heavy freezing rain"
    assert weather.get_weather_description(77) == "Snow grains"
    assert weather.get_weather_description(85) == "Light snow showers"
    assert weather.get_weather_description(86) == "Heavy snow showers"
    assert weather.get_weather_description(None) == "Conditions unavailable"


def test_plain_condition_normalizes_technical_strings():
    assert weather.plain_condition("Slight rain") == "Light rain"
    assert weather.plain_condition("Slight snow") == "Light snow"
    assert weather.plain_condition("Depositing rime fog") == "Icy fog"
    assert weather.plain_condition("Dense drizzle") == "Heavy drizzle"
    assert weather.plain_condition("Mainly clear") == "Mostly clear"
    assert weather.plain_condition("Violent rain showers") == "Heavy rain showers"
    assert weather.plain_condition("Partly cloudy") == "Partly cloudy"


def test_normalize_payload_maps_all_sections():
    bundle = weather.normalize_weather_payload(sample_payload(), 51.5, -0.12)
    current = bundle["weather"]
    assert current["temperature"] == 4.2
    assert current["feels_like"] == 1.8
    assert current["humidity"] == 82
    assert current["wind_speed"] == 18.5
    assert current["wind_direction"] == 225
    assert current["condition"] == "Slight rain"

    assert len(bundle["forecast"]) == 2
    today = bundle["forecast"][0]
    assert today["date"] == "2026-01-01"
    assert today["temperature_max"] == 6.0
    assert today["temperature_min"] == 1.0
    assert today["precipitation"] == 2.4
    assert today["rain_probability"] == 80
    assert today["condition"] == "Slight rain"

    assert len(bundle["hourly"]) == 3
    hour = bundle["hourly"][1]
    assert hour["time"] == "13:00"
    assert hour["raw_time"] == "2026-01-01T13:00"
    assert hour["temperature"] == 4.8
    assert hour["rain_probability"] == 55


def test_normalize_payload_tolerates_missing_and_short_arrays():
    payload = {
        "current": {"weather_code": 0},
        "daily": {
            "time": ["2026-01-01", "2026-01-02"],
            "weather_code": [0],
            "temperature_2m_max": [10.0],
            "temperature_2m_min": [],
            "precipitation_sum": [0.0],
            "precipitation_probability_max": [0],
            "wind_speed_10m_max": [],
        },
        "hourly": {},
    }
    bundle = weather.normalize_weather_payload(payload, 1.0, 2.0)
    assert bundle["weather"]["temperature"] == 0.0
    assert bundle["weather"]["condition"] == "Clear sky"
    assert len(bundle["forecast"]) == 2
    assert bundle["forecast"][1]["temperature_max"] == 0.0
    assert bundle["forecast"][1]["temperature_min"] == 0.0
    assert bundle["hourly"] == []

    empty = weather.normalize_weather_payload({}, 3.0, 4.0)
    assert empty["weather"]["condition"] == "Conditions unavailable"
    assert empty["forecast"] == []
    assert empty["hourly"] == []


async def test_get_bundle_deduplicates_concurrent_fetches(monkeypatch):
    calls = 0
    payload = sample_payload()

    async def fake_fetch(lat, lon):
        nonlocal calls
        calls += 1
        await asyncio.sleep(0.05)
        return weather.normalize_weather_payload(payload, lat, lon)

    monkeypatch.setattr(weather, "_fetch_bundle", fake_fetch)

    results = await asyncio.gather(
        weather.get_bundle(51.5, -0.12),
        weather.get_bundle(51.5, -0.12),
        weather.get_bundle(51.5, -0.12),
    )
    assert calls == 1
    assert all(r.data["weather"]["temperature"] == 4.2 for r in results)
    assert results[0].source in {"fresh", "cache"}


async def test_get_bundle_returns_cache_on_second_call(monkeypatch):
    calls = 0

    async def fake_fetch(lat, lon):
        nonlocal calls
        calls += 1
        return weather.normalize_weather_payload(sample_payload(), lat, lon)

    monkeypatch.setattr(weather, "_fetch_bundle", fake_fetch)

    first = await weather.get_bundle(10.0, 20.0)
    second = await weather.get_bundle(10.0, 20.0)
    assert calls == 1
    assert first.source == "fresh"
    assert second.source == "cache"


async def test_get_bundle_falls_back_to_stale_cache(monkeypatch):
    async def ok_fetch(lat, lon):
        return weather.normalize_weather_payload(sample_payload(), lat, lon)

    monkeypatch.setattr(weather, "_fetch_bundle", ok_fetch)
    first = await weather.get_bundle(10.0, 20.0)

    cache_obj = cache.get_weather_cache()
    key = cache.coordinate_key(10.0, 20.0)
    cache_obj._store[key].stored_at = time.monotonic() - config.WEATHER_CACHE_TTL - 5

    async def failing_fetch(lat, lon):
        raise http_client.RetryExhausted(
            provider="open-meteo",
            operation="bundle",
            kind="http",
            attempts=4,
            last_status=503,
            detail="HTTP 503",
        )

    monkeypatch.setattr(weather, "_fetch_bundle", failing_fetch)
    stale = await weather.get_bundle(10.0, 20.0)
    assert stale.source == "stale"
    assert stale.data == first.data


async def test_get_bundle_raises_when_no_cache_and_provider_fails(monkeypatch):
    async def failing_fetch(lat, lon):
        raise http_client.RetryExhausted(
            provider="open-meteo",
            operation="bundle",
            kind="transport",
            attempts=4,
            last_status=None,
            detail="ConnectError",
        )

    monkeypatch.setattr(weather, "_fetch_bundle", failing_fetch)
    with pytest.raises(ProviderUnavailable):
        await weather.get_bundle(5.0, 6.0)


async def test_section_helpers_return_their_slices(monkeypatch):
    bundle = weather.normalize_weather_payload(sample_payload(), 1.0, 2.0)

    async def fake_bundle(lat, lon):
        return weather.WeatherResult(data=bundle, source="cache")

    monkeypatch.setattr(weather, "get_bundle", fake_bundle)

    current = await weather.get_weather(1.0, 2.0)
    forecast = await weather.get_forecast(1.0, 2.0)
    hourly = await weather.get_hourly_forecast(1.0, 2.0)
    assert current.data == bundle["weather"]
    assert forecast.data == bundle["forecast"]
    assert hourly.data == bundle["hourly"]
    assert current.source == forecast.source == hourly.source == "cache"
