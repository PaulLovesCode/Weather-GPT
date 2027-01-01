import logging
import math
from contextlib import asynccontextmanager
from typing import Any

from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator

import config
import http_client
from cache import ProviderUnavailable
from geocoding import (
    GeocodingUnavailable,
    IPGeolocationUnavailable,
    _coordinate_fallback,
    get_coordinates,
    locate_by_ip,
    reverse_geocode,
    search_locations,
)
from intent import parse_intent, understand_weather_question
from llm import generate_weather_response
from ratelimit import (
    RATE_SCOPES,
    client_ip_from_request,
    get_rate_limiter,
    rate_limit,
)
from weather import (
    WeatherResult,
    get_bundle,
    get_forecast,
    get_hourly_forecast,
    get_weather,
)

config.setup_logging()
logger = logging.getLogger("weathergpt.api")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    http_client.get_shared_client()
    try:
        yield
    finally:
        await http_client.close_shared_client()


app = FastAPI(
    title="WeatherGPT API",
    description="AI-powered conversational weather intelligence platform",
    version="0.2.0",
    lifespan=lifespan,
)


def _parse_cors_origins() -> list[str]:
    """Read CORS_ORIGINS env var (comma-separated exact origins)."""
    import os

    raw = os.getenv(
        "CORS_ORIGINS",
        (
            "http://localhost:3000,"
            "http://127.0.0.1:3000,"
            "https://atmosphereai.vercel.app,"
            "https://weather2-git-main-atmosphereai.vercel.app"
        ),
    )
    return [
        origin.strip().rstrip("/").lower()
        for origin in raw.split(",")
        if origin.strip()
    ]


_CORS_ORIGINS = _parse_cors_origins()
_CORS_ORIGIN_REGEX = config.CORS_ORIGIN_REGEX.strip() or None

app.add_middleware(
    CORSMiddleware,
    allow_origins=_CORS_ORIGINS,
    allow_origin_regex=_CORS_ORIGIN_REGEX,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ============================================================
# Error helpers
# ============================================================

def _error_response(
    status: int,
    code: str,
    message: str,
    retryable: bool,
    headers: dict[str, str] | None = None,
) -> JSONResponse:
    return JSONResponse(
        status_code=status,
        content={
            "detail": message,
            "error": {
                "code": code,
                "message": message,
                "retryable": retryable,
            },
        },
        headers=headers,
    )


def _validate_coords(lat: float, lon: float) -> tuple[float, float]:
    """Reject NaN, infinity and out-of-range coordinates with HTTP 400."""
    bad = (
        not math.isfinite(lat)
        or not math.isfinite(lon)
        or lat < -90
        or lat > 90
        or lon < -180
        or lon > 180
    )
    if bad:
        raise HTTPException(
            status_code=400,
            detail="Latitude or longitude is invalid.",
        )
    return lat, lon


def _clean_city(city: str) -> str:
    cleaned = " ".join((city or "").split())
    if not cleaned:
        raise HTTPException(
            status_code=400,
            detail="Please enter a city name.",
        )
    if len(cleaned) > config.MAX_CITY_QUERY_LENGTH:
        raise HTTPException(
            status_code=400,
            detail=(
                f"City name is too long (max {config.MAX_CITY_QUERY_LENGTH} "
                "characters)."
            ),
        )
    return cleaned


def _city_not_found() -> JSONResponse:
    return _error_response(
        404,
        "LOCATION_NOT_FOUND",
        "Location not found",
        False,
    )


def _weather_unavailable() -> JSONResponse:
    return _error_response(
        503,
        "WEATHER_SERVICE_UNAVAILABLE",
        "Weather service is temporarily unavailable. Please try again shortly.",
        True,
    )


async def _resolve_city(city: str) -> dict[str, Any] | None:
    try:
        return await get_coordinates(city)
    except GeocodingUnavailable:
        raise HTTPException(
            status_code=503,
            detail="Location search is temporarily unavailable. Please try again shortly.",
        )


# ============================================================
# ROOT / HEALTH
# ============================================================

@app.get("/")
def root():
    return {
        "message": "WeatherGPT API is running",
        "version": "0.2.0",
    }


@app.get("/api/health")
def health():
    return {
        "status": "healthy",
    }


# ============================================================
# CITY-BASED WEATHER
# ============================================================

@app.get(
    "/api/weather",
    dependencies=[Depends(rate_limit(config.WEATHER_RATE_LIMIT, scope="weather"))],
)
async def weather(city: str):
    city = _clean_city(city)
    location = await _resolve_city(city)
    if location is None:
        return _city_not_found()

    try:
        weather_result = await get_weather(
            location["latitude"], location["longitude"]
        )
    except ProviderUnavailable:
        return _weather_unavailable()

    data, source = weather_result.data, weather_result.source
    return {
        "location": location,
        "weather": data,
        "cached": source in ("cache", "stale"),
        "degraded": source == "stale",
    }


# ============================================================
# COORDINATE-BASED WEATHER
# ============================================================

async def _safe_reverse_geocode(
    lat: float, lon: float, request: Request
) -> dict[str, Any]:
    """Reverse geocode with rate limiting; never raises."""
    scope, limit, window_seconds = RATE_SCOPES["geocoding"]
    limiter = get_rate_limiter()
    client_ip = client_ip_from_request(request)
    allowed = await limiter.is_allowed(scope, client_ip, limit, window_seconds)
    if not allowed:
        logger.warning(
            "geocoder provider=nominatim rate_limited ip=%s; using coordinate fallback",
            client_ip,
        )
        return _coordinate_fallback(lat, lon)

    return await reverse_geocode(lat, lon)


@app.get(
    "/api/weather/current",
    dependencies=[Depends(rate_limit(config.WEATHER_RATE_LIMIT, scope="weather"))],
)
async def current_weather(
    request: Request,
    lat: float = Query(...),
    lon: float = Query(...),
):
    lat, lon = _validate_coords(lat, lon)
    location = await _safe_reverse_geocode(lat, lon, request)

    try:
        weather_result = await get_weather(lat, lon)
    except ProviderUnavailable:
        return _weather_unavailable()

    return {
        "location": location,
        "weather": weather_result.data,
        "cached": weather_result.source in ("cache", "stale"),
        "degraded": weather_result.source == "stale",
    }


# ============================================================
# CITY LOCATION / SEARCH
# ============================================================

@app.get(
    "/api/location",
    dependencies=[Depends(rate_limit("20/minute", scope="location"))],
)
async def location(city: str):
    city = _clean_city(city)
    result = await _resolve_city(city)
    if result is None:
        return _city_not_found()
    return result


@app.get(
    "/api/location/ip",
    dependencies=[Depends(rate_limit("20/minute", scope="location"))],
)
async def ip_location(request: Request):
    """Approximate location from the client's IP address (city-level)."""
    client_ip = client_ip_from_request(request)
    try:
        return await locate_by_ip(client_ip)
    except IPGeolocationUnavailable:
        return _error_response(
            503,
            "IP_LOCATION_UNAVAILABLE",
            "Couldn't estimate your location from your network. "
            "Please search for a city instead.",
            True,
        )


@app.get(
    "/api/locations",
    dependencies=[Depends(rate_limit("20/minute", scope="location"))],
)
async def locations(city: str):
    city = _clean_city(city)
    try:
        results = await search_locations(city)
    except GeocodingUnavailable:
        raise HTTPException(
            status_code=503,
            detail="Location search is temporarily unavailable. Please try again shortly.",
        )
    if not results:
        return _city_not_found()
    return {"results": results}


# ============================================================
# CITY-BASED FORECAST
# ============================================================

@app.get(
    "/api/forecast",
    dependencies=[Depends(rate_limit(config.FORECAST_RATE_LIMIT, scope="forecast"))],
)
async def forecast(city: str):
    city = _clean_city(city)
    location = await _resolve_city(city)
    if location is None:
        return _city_not_found()

    try:
        bundle = await get_bundle(location["latitude"], location["longitude"])
    except ProviderUnavailable:
        return _weather_unavailable()

    return {
        "location": location,
        "forecast": bundle.data["forecast"],
        "hourly": bundle.data["hourly"],
    }


# ============================================================
# COORDINATE-BASED FORECAST
# ============================================================

@app.get(
    "/api/forecast/current",
    dependencies=[Depends(rate_limit(config.FORECAST_RATE_LIMIT, scope="forecast"))],
)
async def current_forecast(
    request: Request,
    lat: float = Query(...),
    lon: float = Query(...),
):
    lat, lon = _validate_coords(lat, lon)
    location = await _safe_reverse_geocode(lat, lon, request)

    try:
        bundle = await get_bundle(lat, lon)
    except ProviderUnavailable:
        return _weather_unavailable()

    return {
        "location": location,
        "forecast": bundle.data["forecast"],
        "hourly": bundle.data["hourly"],
    }


def _unwrap(result: Any, label: str, default: Any) -> Any:
    """Unpack a WeatherResult or catch a ProviderUnavailable exception."""
    if isinstance(result, BaseException):
        logger.warning("%s unavailable", label)
        return default
    if isinstance(result, WeatherResult):
        return result.data
    return default


# ============================================================
# /api/current  (single combined coordinate request)
# ============================================================

@app.get(
    "/api/current",
    dependencies=[Depends(rate_limit(config.CURRENT_RATE_LIMIT, scope="current"))],
)
async def current(
    request: Request,
    lat: float = Query(...),
    lon: float = Query(...),
):
    lat, lon = _validate_coords(lat, lon)
    location = await _safe_reverse_geocode(lat, lon, request)

    try:
        bundle = await get_bundle(lat, lon)
    except ProviderUnavailable:
        return _weather_unavailable()

    data = bundle.data
    source = bundle.source
    return {
        "location": location,
        "weather": data["weather"],
        "forecast": data["forecast"],
        "hourly": data["hourly"],
        "cached": source in ("cache", "stale"),
        "degraded": source == "stale",
        "source_status": {
            "weather": source,
            "forecast": source,
            "hourly": source,
            "location": "fresh",
        },
    }


def result_source(result: Any) -> str:
    if isinstance(result, BaseException):
        return "error"
    if isinstance(result, WeatherResult):
        return result.source
    return "unknown"


# ============================================================
# DEDICATED HOURLY FORECAST
# ============================================================

@app.get(
    "/api/forecast/hourly",
    dependencies=[Depends(rate_limit(config.FORECAST_RATE_LIMIT, scope="forecast"))],
)
async def hourly_forecast(city: str):
    city = _clean_city(city)
    location = await _resolve_city(city)
    if location is None:
        return _city_not_found()

    try:
        hourly_result = await get_hourly_forecast(
            location["latitude"], location["longitude"]
        )
    except ProviderUnavailable:
        return _weather_unavailable()

    return {
        "location": location,
        "hourly": hourly_result.data,
    }


@app.get(
    "/api/forecast/hourly/current",
    dependencies=[Depends(rate_limit(config.FORECAST_RATE_LIMIT, scope="forecast"))],
)
async def current_hourly_forecast(
    request: Request,
    lat: float = Query(...),
    lon: float = Query(...),
):
    lat, lon = _validate_coords(lat, lon)
    location = await _safe_reverse_geocode(lat, lon, request)

    try:
        hourly_result = await get_hourly_forecast(lat, lon)
    except ProviderUnavailable:
        return _weather_unavailable()

    return {
        "location": location,
        "hourly": hourly_result.data,
    }


# ============================================================
# CHAT
# ============================================================

class ChatRequest(BaseModel):
    message: str = Field(..., min_length=1)
    previous_location: str | None = None
    history: list[str] = Field(default_factory=list)
    unit: str | None = None

    @field_validator("message")
    @classmethod
    def _check_message(cls, value: str) -> str:
        if not value or not value.strip():
            raise ValueError("Message cannot be empty.")
        if len(value) > config.MAX_CHAT_MESSAGE_LENGTH:
            raise ValueError(
                f"Message too long (max {config.MAX_CHAT_MESSAGE_LENGTH} "
                "characters)."
            )
        return value

    @field_validator("history")
    @classmethod
    def _check_history_size(cls, value: list[str]) -> list[str]:
        if len(value) > config.MAX_CHAT_HISTORY:
            raise ValueError(
                f"Conversation history too large (max {config.MAX_CHAT_HISTORY} "
                "messages)."
            )
        return value


class IntentRequest(BaseModel):
    message: str = Field(
        ..., min_length=1, max_length=config.MAX_CHAT_MESSAGE_LENGTH
    )


def _location_from_history(history: list[str]) -> str | None:
    for line in reversed(history):
        if not isinstance(line, str):
            continue
        parsed = parse_intent(line)
        if parsed.location:
            return parsed.location
    return None


@app.post(
    "/api/chat",
    dependencies=[Depends(rate_limit(config.CHAT_RATE_LIMIT, scope="chat"))],
)
async def chat(request: ChatRequest):
    message = request.message.strip()
    intent = await understand_weather_question(message)

    city = intent.location
    if not city and request.previous_location:
        city = request.previous_location
    if not city:
        city = _location_from_history(request.history)

    if not city:
        return {
            "reply": "Please tell me which city you want weather information for.",
        }

    city = _clean_city(city)
    try:
        location = await get_coordinates(city)
    except GeocodingUnavailable:
        return {
            "reply": (
                "I can't look up locations right now. Please try again in a "
                "moment."
            )
        }

    if location is None:
        return {
            "reply": f"I couldn't find the location '{city}'.",
        }

    try:
        bundle = await get_bundle(location["latitude"], location["longitude"])
    except ProviderUnavailable:
        return {
            "reply": (
                "I'm sorry, the weather service is temporarily unavailable. "
                "Please try again shortly."
            ),
            "location": location,
        }

    data = bundle.data
    try:
        reply = await generate_weather_response(
            user_message=message,
            weather_data=data["weather"],
            forecast_data=data["forecast"],
            hourly_data=data["hourly"],
            location_name=location.get("name", city),
            unit=request.unit,
            history=request.history,
            request_type=intent.request_type,
            time_period=intent.time_period,
        )
    except Exception:
        logger.exception("chat response composition failed; using basic fallback")
        from llm import compose_weather_reply

        reply = compose_weather_reply(
            location_name=location.get("name", city),
            weather_data=data["weather"],
            forecast_data=data["forecast"],
            hourly_data=data["hourly"],
            request_type=intent.request_type,
            time_period=intent.time_period,
            unit=request.unit,
        )

    return {
        "reply": reply,
        "location": location,
        "cached": bundle.source in ("cache", "stale"),
        "degraded": bundle.source == "stale",
    }


# ============================================================
# TEST INTENT
# ============================================================

@app.post(
    "/api/test-intent",
    dependencies=[Depends(rate_limit(config.CHAT_RATE_LIMIT, scope="chat"))],
)
async def test_intent(request: IntentRequest):
    intent = await understand_weather_question(request.message)
    return intent.model_dump()


# ============================================================
# Global error handlers
# ============================================================

@app.exception_handler(ProviderUnavailable)
async def _provider_unavailable_handler(request: Request, exc: ProviderUnavailable):
    return _weather_unavailable()


@app.exception_handler(GeocodingUnavailable)
async def _geocoding_unavailable_handler(
    request: Request, exc: GeocodingUnavailable
):
    return _error_response(
        503,
        "GEOCODING_SERVICE_UNAVAILABLE",
        "Location search is temporarily unavailable. Please try again shortly.",
        True,
    )


@app.exception_handler(RequestValidationError)
async def _validation_error_handler(request: Request, exc: RequestValidationError):
    errors = exc.errors()
    if errors:
        first = errors[0]
        loc = ".".join(str(part) for part in first.get("loc", []) if part != "body")
        msg = first.get("msg", "Invalid request.")
        message = f"{loc}: {msg}" if loc else msg
    else:
        message = "Invalid request."
    return _error_response(422, "VALIDATION_ERROR", message, False)


@app.exception_handler(HTTPException)
async def _http_exception_handler(request: Request, exc: HTTPException):
    headers = dict(exc.headers) if exc.headers else None
    if exc.status_code == 429:
        return _error_response(
            429,
            "RATE_LIMITED",
            "Too many requests. Please try again later.",
            True,
            headers=headers,
        )
    if exc.status_code == 404:
        return _error_response(
            404, "LOCATION_NOT_FOUND", str(exc.detail), False, headers=headers
        )
    return _error_response(
        exc.status_code,
        "VALIDATION_ERROR" if exc.status_code in (400, 422) else "ERROR",
        str(exc.detail),
        False,
        headers=headers,
    )


@app.exception_handler(Exception)
async def _unhandled_exception_handler(request: Request, exc: Exception):
    logger.exception("Unhandled error on %s %s", request.method, request.url.path)
    return _error_response(
        500,
        "INTERNAL_ERROR",
        "Something went wrong on our side. Please try again shortly.",
        True,
    )
