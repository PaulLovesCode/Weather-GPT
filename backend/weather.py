"""Open-Meteo weather provider access.

Every provider call is bounded by:
  - explicit timeouts (see config / http_client)
  - bounded retries with exponential backoff + jitter
  - TTL caching keyed on rounded coordinates
  - single-flight deduplication
  - stale-cache fallback when the provider is temporarily unavailable

Current conditions, the 7-day forecast and the 24-hour forecast are fetched
in a single Open-Meteo request and cached together as a bundle. The public
helpers (``get_weather``, ``get_forecast``, ``get_hourly_forecast``) return a
:class:`WeatherResult` carrying the matching slice plus a ``source`` marker
("fresh", "cache", "stale") so existing endpoint payloads stay unchanged.
"""

import logging
import math
import time
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Awaitable, Callable

import httpx

import config
import http_client
from cache import (
    ProviderUnavailable,
    coordinate_key,
    get_weather_cache,
)

logger = logging.getLogger("weathergpt.weather")

WEATHER_HEADERS = {
    "User-Agent": config.NOMINATIM_USER_AGENT,
}

OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast"

WEATHER_CODES: dict[int, str] = {
    0: "Clear sky",
    1: "Mainly clear",
    2: "Partly cloudy",
    3: "Overcast",
    45: "Fog",
    48: "Depositing rime fog",
    51: "Light drizzle",
    53: "Moderate drizzle",
    55: "Dense drizzle",
    56: "Light freezing drizzle",
    57: "Heavy freezing drizzle",
    61: "Slight rain",
    63: "Moderate rain",
    65: "Heavy rain",
    66: "Light freezing rain",
    67: "Heavy freezing rain",
    71: "Slight snow",
    73: "Moderate snow",
    75: "Heavy snow",
    77: "Snow grains",
    80: "Slight rain showers",
    81: "Moderate rain showers",
    82: "Violent rain showers",
    85: "Light snow showers",
    86: "Heavy snow showers",
    95: "Thunderstorm",
    96: "Thunderstorm with slight hail",
    99: "Thunderstorm with heavy hail",
}

# Everyday wording used in conversational replies (the API condition
# strings stay unchanged for backward compatibility with existing clients).
PLAIN_CONDITIONS: dict[str, str] = {
    "slight rain": "Light rain",
    "slight snow": "Light snow",
    "slight rain showers": "Light rain showers",
    "dense drizzle": "Heavy drizzle",
    "dense freezing drizzle": "Heavy freezing drizzle",
    "depositing rime fog": "Icy fog",
    "violent rain showers": "Heavy rain showers",
    "mainly clear": "Mostly clear",
    "thunderstorm with slight hail": "Thunderstorm with light hail",
}


@dataclass
class WeatherResult:
    data: Any
    source: str  # "fresh" (just fetched) | "cache" (fresh cache hit) | "stale"


def get_weather_description(weather_code: int | None) -> str:
    if weather_code is None:
        return "Conditions unavailable"
    try:
        code = int(weather_code)
    except (TypeError, ValueError):
        return "Conditions unavailable"
    return WEATHER_CODES.get(code, "Partly cloudy")


def plain_condition(condition: str | None) -> str:
    if not condition:
        return "Conditions unavailable"
    trimmed = condition.strip()
    return PLAIN_CONDITIONS.get(trimmed.lower(), trimmed)


def _as_float(value: Any, default: float = 0.0) -> float:
    if value is None or isinstance(value, bool):
        return default
    try:
        number = float(value)
    except (TypeError, ValueError):
        return default
    if not math.isfinite(number):
        return default
    return number


def _as_int(value: Any, default: int = 0) -> int:
    if value is None or isinstance(value, bool):
        return default
    try:
        number = float(value)
    except (TypeError, ValueError):
        return default
    if not math.isfinite(number):
        return default
    return int(round(number))


def _dict_section(payload: dict[str, Any], key: str) -> dict[str, Any]:
    section = payload.get(key)
    return section if isinstance(section, dict) else {}


def _list_at(section: dict[str, Any], key: str, index: int) -> Any:
    values = section.get(key)
    if not isinstance(values, list) or index >= len(values):
        return None
    return values[index]


def _format_hour(raw_time: Any) -> str:
    if not isinstance(raw_time, str):
        return str(raw_time) if raw_time is not None else ""
    try:
        return datetime.fromisoformat(raw_time).strftime("%H:%M")
    except ValueError:
        return raw_time.split("T")[-1][:5] if "T" in raw_time else raw_time


def normalize_weather_payload(
    payload: dict[str, Any], latitude: float, longitude: float
) -> dict[str, Any]:
    """Turn an Open-Meteo response into the app's stable bundle shape.

    Missing or malformed arrays never raise: each entry falls back to a
    neutral value so callers always receive a usable payload.
    """
    if not isinstance(payload, dict):
        payload = {}

    current = _dict_section(payload, "current")
    current_condition = get_weather_description(current.get("weather_code"))
    weather_payload = {
        "location": {
            "latitude": payload.get("latitude", latitude),
            "longitude": payload.get("longitude", longitude),
        },
        "time": current.get("time"),
        "temperature": _as_float(current.get("temperature_2m")),
        "feels_like": _as_float(current.get("apparent_temperature")),
        "humidity": _as_int(current.get("relative_humidity_2m")),
        "precipitation": _as_float(current.get("precipitation")),
        "wind_speed": _as_float(current.get("wind_speed_10m")),
        "wind_direction": _as_int(current.get("wind_direction_10m")),
        "condition": current_condition,
    }

    daily = _dict_section(payload, "daily")
    daily_times = daily.get("time") if isinstance(daily.get("time"), list) else []
    forecast: list[dict[str, Any]] = []
    for i, date in enumerate(daily_times):
        forecast.append(
            {
                "date": date,
                "temperature_max": _as_float(
                    _list_at(daily, "temperature_2m_max", i)
                ),
                "temperature_min": _as_float(
                    _list_at(daily, "temperature_2m_min", i)
                ),
                "precipitation": _as_float(
                    _list_at(daily, "precipitation_sum", i)
                ),
                "rain_probability": _as_int(
                    _list_at(daily, "precipitation_probability_max", i)
                ),
                "wind_speed_max": _as_float(
                    _list_at(daily, "wind_speed_10m_max", i)
                ),
                "condition": get_weather_description(
                    _list_at(daily, "weather_code", i)
                ),
            }
        )

    hourly = _dict_section(payload, "hourly")
    hourly_times = (
        hourly.get("time") if isinstance(hourly.get("time"), list) else []
    )
    hourly_list: list[dict[str, Any]] = []
    for i in range(min(len(hourly_times), 24)):
        raw_time = hourly_times[i]
        hourly_list.append(
            {
                "time": _format_hour(raw_time),
                "raw_time": raw_time,
                "temperature": _as_float(
                    _list_at(hourly, "temperature_2m", i)
                ),
                "rain_probability": _as_int(
                    _list_at(hourly, "precipitation_probability", i)
                ),
                "condition": get_weather_description(
                    _list_at(hourly, "weather_code", i)
                ),
                "wind_speed": _as_float(
                    _list_at(hourly, "wind_speed_10m", i)
                ),
            }
        )

    return {
        "weather": weather_payload,
        "forecast": forecast,
        "hourly": hourly_list,
    }


async def _fetch_json(
    params: dict[str, Any],
    operation: str,
    client: httpx.AsyncClient | None = None,
) -> dict[str, Any]:
    """Fetch and decode Open-Meteo JSON with bounded retries."""
    response = await http_client.get(
        OPEN_METEO_URL,
        provider="open-meteo",
        operation=operation,
        params=params,
        headers=WEATHER_HEADERS,
        client=client,
    )
    return response.json()


async def _fetch_bundle(
    latitude: float, longitude: float
) -> dict[str, Any]:
    params = {
        "latitude": latitude,
        "longitude": longitude,
        "current": (
            "temperature_2m,"
            "relative_humidity_2m,"
            "apparent_temperature,"
            "precipitation,"
            "weather_code,"
            "wind_speed_10m,"
            "wind_direction_10m"
        ),
        "hourly": (
            "temperature_2m,"
            "precipitation_probability,"
            "weather_code,"
            "wind_speed_10m"
        ),
        "daily": (
            "weather_code,"
            "temperature_2m_max,"
            "temperature_2m_min,"
            "precipitation_sum,"
            "precipitation_probability_max,"
            "wind_speed_10m_max"
        ),
        "timezone": "auto",
        "forecast_days": 7,
        "forecast_hours": 24,
    }
    start = time.monotonic()
    payload = await _fetch_json(params, "bundle")
    elapsed = time.monotonic() - start
    bundle = normalize_weather_payload(payload, latitude, longitude)
    logger.info(
        "weather provider=open-meteo operation=bundle status=200 elapsed=%.2fs",
        elapsed,
    )
    return bundle


_PROVIDER_FAILURES = (
    ProviderUnavailable,
    http_client.RetryExhausted,
    httpx.HTTPError,
    ValueError,
    TypeError,
)


async def get_bundle(latitude: float, longitude: float) -> WeatherResult:
    """Return current + forecast + hourly data from one cached fetch."""
    key = coordinate_key(latitude, longitude)
    ttl = config.WEATHER_CACHE_TTL
    cache = get_weather_cache()

    fresh = await cache.get_fresh(key, ttl)
    if fresh is not None:
        return WeatherResult(data=fresh, source="cache")

    try:
        value = await cache.get_or_fetch(
            key, ttl, lambda: _fetch_bundle(latitude, longitude)
        )
        return WeatherResult(data=value, source="fresh")
    except _PROVIDER_FAILURES:
        logger.warning(
            "Open-Meteo unavailable; returning stale cached bundle key=%s", key
        )
        stale = await cache.get_stale(key)
        if stale is not None:
            return WeatherResult(data=stale, source="stale")
        raise ProviderUnavailable("weather bundle unavailable") from None


async def get_weather(latitude: float, longitude: float) -> WeatherResult:
    """Current weather, cached by rounded coordinates."""
    bundle = await get_bundle(latitude, longitude)
    return WeatherResult(data=bundle.data["weather"], source=bundle.source)


async def get_forecast(latitude: float, longitude: float) -> WeatherResult:
    """7-day daily forecast, cached by rounded coordinates."""
    bundle = await get_bundle(latitude, longitude)
    return WeatherResult(data=bundle.data["forecast"], source=bundle.source)


async def get_hourly_forecast(
    latitude: float, longitude: float
) -> WeatherResult:
    """24-hour hourly forecast, cached by rounded coordinates."""
    bundle = await get_bundle(latitude, longitude)
    return WeatherResult(data=bundle.data["hourly"], source=bundle.source)
