import time

import httpx
import pytest

import config
import main
import ratelimit
from cache import ProviderUnavailable
from weather import WeatherResult


def sample_bundle():
    return {
        "weather": {
            "time": "2026-01-01T12:00",
            "temperature": 4.2,
            "feels_like": 1.8,
            "humidity": 82,
            "precipitation": 0.4,
            "wind_speed": 18.5,
            "wind_direction": 225,
            "condition": "Slight rain",
        },
        "forecast": [
            {
                "date": "2026-01-01",
                "temperature_max": 6.0,
                "temperature_min": 1.0,
                "precipitation": 2.4,
                "rain_probability": 80,
                "wind_speed_max": 24.0,
                "condition": "Slight rain",
            },
            {
                "date": "2026-01-02",
                "temperature_max": 8.0,
                "temperature_min": 2.0,
                "precipitation": 0.0,
                "rain_probability": 10,
                "wind_speed_max": 12.0,
                "condition": "Clear sky",
            },
        ],
        "hourly": [
            {
                "time": "12:00",
                "raw_time": "2026-01-01T12:00",
                "temperature": 4.2,
                "rain_probability": 70,
                "condition": "Moderate rain",
                "wind_speed": 18.5,
            }
        ],
    }


LONDON = {
    "name": "London",
    "latitude": 51.5,
    "longitude": -0.12,
    "country": "United Kingdom",
}


def make_client():
    transport = httpx.ASGITransport(app=main.app, raise_app_exceptions=False)
    return httpx.AsyncClient(transport=transport, base_url="http://testserver")


def fake_resolver(city):
    return LONDON


def fake_bundle_result():
    return WeatherResult(data=sample_bundle(), source="fresh")


async def test_health():
    async with make_client() as client:
        res = await client.get("/api/health")
        assert res.status_code == 200
        assert res.json() == {"status": "healthy"}


async def test_weather_success(monkeypatch):
    async def fake_coords(city):
        return LONDON

    async def fake_weather(lat, lon):
        return WeatherResult(data=sample_bundle()["weather"], source="cache")

    monkeypatch.setattr(main, "get_coordinates", fake_coords)
    monkeypatch.setattr(main, "get_weather", fake_weather)

    async with make_client() as client:
        res = await client.get("/api/weather", params={"city": "London"})
        assert res.status_code == 200
        body = res.json()
        assert body["location"]["name"] == "London"
        assert body["weather"]["temperature"] == 4.2
        assert body["cached"] is True
        assert body["degraded"] is False


async def test_weather_location_not_found_is_404(monkeypatch):
    async def fake_coords(city):
        return None

    monkeypatch.setattr(main, "get_coordinates", fake_coords)
    async with make_client() as client:
        res = await client.get("/api/weather", params={"city": "Nowhereville"})
        assert res.status_code == 404
        body = res.json()
        assert body["detail"] == "Location not found"
        assert body["error"]["code"] == "LOCATION_NOT_FOUND"


async def test_weather_blank_city_is_400():
    async with make_client() as client:
        res = await client.get("/api/weather", params={"city": "   "})
        assert res.status_code == 400
        assert res.json()["error"]["code"] == "VALIDATION_ERROR"


async def test_weather_missing_city_is_422_envelope():
    async with make_client() as client:
        res = await client.get("/api/weather")
        assert res.status_code == 422
        body = res.json()
        assert isinstance(body["detail"], str)
        assert body["error"]["code"] == "VALIDATION_ERROR"


async def test_weather_provider_unavailable_is_503(monkeypatch):
    async def fake_coords(city):
        return LONDON

    async def failing_weather(lat, lon):
        raise ProviderUnavailable("down")

    monkeypatch.setattr(main, "get_coordinates", fake_coords)
    monkeypatch.setattr(main, "get_weather", failing_weather)
    async with make_client() as client:
        res = await client.get("/api/weather", params={"city": "London"})
        assert res.status_code == 503
        assert res.json()["error"]["code"] == "WEATHER_SERVICE_UNAVAILABLE"


async def test_weather_geocoding_unavailable_is_503(monkeypatch):
    from geocoding import GeocodingUnavailable

    async def failing_coords(city):
        raise GeocodingUnavailable("down")

    monkeypatch.setattr(main, "get_coordinates", failing_coords)
    async with make_client() as client:
        res = await client.get("/api/weather", params={"city": "London"})
        assert res.status_code == 503


async def test_locations_and_location_endpoints(monkeypatch):
    async def fake_search(city):
        return [LONDON]

    async def fake_coords(city):
        return LONDON

    monkeypatch.setattr(main, "search_locations", fake_search)
    monkeypatch.setattr(main, "get_coordinates", fake_coords)
    async with make_client() as client:
        res = await client.get("/api/locations", params={"city": "London"})
        assert res.status_code == 200
        assert res.json()["results"][0]["name"] == "London"

        res = await client.get("/api/location", params={"city": "London"})
        assert res.status_code == 200
        assert res.json()["name"] == "London"

    async def no_results(city):
        return []

    monkeypatch.setattr(main, "search_locations", no_results)
    monkeypatch.setattr(main, "get_coordinates", lambda city: _none())
    async with make_client() as client:
        res = await client.get("/api/locations", params={"city": "Nowhere"})
        assert res.status_code == 404


async def _none():
    return None


async def test_forecast_endpoint_uses_bundle(monkeypatch):
    async def fake_coords(city):
        return LONDON

    async def fake_bundle(lat, lon):
        return fake_bundle_result()

    monkeypatch.setattr(main, "get_coordinates", fake_coords)
    monkeypatch.setattr(main, "get_bundle", fake_bundle)
    async with make_client() as client:
        res = await client.get("/api/forecast", params={"city": "London"})
        assert res.status_code == 200
        body = res.json()
        assert len(body["forecast"]) == 2
        assert len(body["hourly"]) == 1


async def test_current_endpoint_returns_combined_bundle(monkeypatch):
    calls = 0

    async def fake_geocode(lat, lon, request):
        return {"name": "London", "latitude": lat, "longitude": lon}

    async def fake_bundle(lat, lon):
        nonlocal calls
        calls += 1
        return WeatherResult(data=sample_bundle(), source="stale")

    monkeypatch.setattr(main, "_safe_reverse_geocode", fake_geocode)
    monkeypatch.setattr(main, "get_bundle", fake_bundle)

    async with make_client() as client:
        res = await client.get("/api/current", params={"lat": 51.5, "lon": -0.12})
        assert res.status_code == 200
        body = res.json()
        assert calls == 1
        assert body["weather"]["temperature"] == 4.2
        assert len(body["forecast"]) == 2
        assert body["degraded"] is True
        assert body["cached"] is True
        assert body["source_status"]["forecast"] == "stale"


async def test_current_rejects_invalid_coordinates():
    async with make_client() as client:
        res = await client.get("/api/current", params={"lat": 999, "lon": 0})
        assert res.status_code == 400
        res = await client.get("/api/current", params={"lat": "abc", "lon": 0})
        assert res.status_code == 422


async def test_unhandled_error_returns_clean_500(monkeypatch):
    async def fake_geocode(lat, lon, request):
        return LONDON

    async def exploding_bundle(lat, lon):
        raise RuntimeError("boom")

    monkeypatch.setattr(main, "_safe_reverse_geocode", fake_geocode)
    monkeypatch.setattr(main, "get_bundle", exploding_bundle)
    async with make_client() as client:
        res = await client.get("/api/current", params={"lat": 1, "lon": 2})
        assert res.status_code == 500
        body = res.json()
        assert body["error"]["code"] == "INTERNAL_ERROR"
        assert "boom" not in res.text


async def test_test_intent_works_without_llm_keys():
    async with make_client() as client:
        res = await client.post(
            "/api/test-intent",
            json={"message": "Will it rain in London today?"},
        )
        assert res.status_code == 200
        assert res.json() == {
            "location": "London",
            "request_type": "rain",
            "time_period": "today",
        }


async def test_chat_answers_rain_question_without_keys(monkeypatch):
    async def fake_coords(city):
        return LONDON

    async def fake_bundle(lat, lon):
        return fake_bundle_result()

    monkeypatch.setattr(main, "get_coordinates", fake_coords)
    monkeypatch.setattr(main, "get_bundle", fake_bundle)
    async with make_client() as client:
        res = await client.post(
            "/api/chat",
            json={"message": "Will it rain in London today?"},
        )
        assert res.status_code == 200
        body = res.json()
        lowered = body["reply"].lower()
        assert "rain is likely" in lowered
        assert "umbrella" in lowered
        assert body["location"]["name"] == "London"


async def test_chat_uses_imperial_unit_when_requested(monkeypatch):
    async def fake_coords(city):
        return LONDON

    async def fake_bundle(lat, lon):
        return fake_bundle_result()

    monkeypatch.setattr(main, "get_coordinates", fake_coords)
    monkeypatch.setattr(main, "get_bundle", fake_bundle)
    async with make_client() as client:
        res = await client.post(
            "/api/chat",
            json={
                "message": "What's the temperature in London?",
                "unit": "imperial",
            },
        )
        assert res.status_code == 200
        reply = res.json()["reply"]
        assert "°F" in reply
        assert "°C" not in reply


async def test_chat_uses_previous_location_and_history(monkeypatch):
    async def fake_coords(city):
        return LONDON

    async def fake_bundle(lat, lon):
        return fake_bundle_result()

    monkeypatch.setattr(main, "get_coordinates", fake_coords)
    monkeypatch.setattr(main, "get_bundle", fake_bundle)
    async with make_client() as client:
        res = await client.post(
            "/api/chat",
            json={
                "message": "What about tomorrow?",
                "previous_location": "London",
            },
        )
        assert res.status_code == 200
        assert "tomorrow" in res.json()["reply"].lower()

        res = await client.post(
            "/api/chat",
            json={
                "message": "Will it rain tomorrow?",
                "history": ["Will it rain in London today?"],
            },
        )
        assert res.status_code == 200
        assert "tomorrow" in res.json()["reply"].lower()


async def test_chat_asks_for_city_and_handles_unknown_city(monkeypatch):
    async with make_client() as client:
        res = await client.post("/api/chat", json={"message": "Will it rain?"})
        assert res.status_code == 200
        assert "which city" in res.json()["reply"].lower()

    async def fake_coords(city):
        return None

    monkeypatch.setattr(main, "get_coordinates", fake_coords)
    async with make_client() as client:
        res = await client.post(
            "/api/chat", json={"message": "Weather in Atlantis?"}
        )
        assert res.status_code == 200
        assert "couldn't find" in res.json()["reply"].lower()


async def test_chat_rejects_too_long_message():
    async with make_client() as client:
        res = await client.post(
            "/api/chat",
            json={"message": "a" * (config.MAX_CHAT_MESSAGE_LENGTH + 1)},
        )
        assert res.status_code == 422
        assert res.json()["error"]["code"] == "VALIDATION_ERROR"


async def test_rate_limit_returns_429_with_retry_after(monkeypatch):
    limiter = ratelimit.get_rate_limiter()
    limit, window = ratelimit._parse_rate(config.CHAT_RATE_LIMIT)
    for _ in range(limit):
        await limiter.check(
            "chat", "127.0.0.1", limit, window
        )
    async with make_client() as client:
        res = await client.post(
            "/api/test-intent", json={"message": "Will it rain in London?"}
        )
        assert res.status_code == 429
        assert res.headers.get("retry-after")
        assert res.json()["error"]["code"] == "RATE_LIMITED"


async def test_cors_allows_vercel_preview_origin():
    async with make_client() as client:
        res = await client.get(
            "/api/health",
            headers={"Origin": "https://weather2-git-feature-test.vercel.app"},
        )
        assert res.status_code == 200
        assert (
            res.headers.get("access-control-allow-origin")
            == "https://weather2-git-feature-test.vercel.app"
        )


async def test_cors_rejects_untrusted_origin():
    async with make_client() as client:
        res = await client.get(
            "/api/health", headers={"Origin": "https://evil.example.com"}
        )
        assert res.status_code == 200
        assert "access-control-allow-origin" not in res.headers
