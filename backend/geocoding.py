"""Geocoding: Open-Meteo city search + Nominatim/BigDataCloud reverse geocoding.

City search:
  - cached (``GEOCODING_CACHE_TTL``) with single-flight deduplication
  - keeps provider relevance order (no country bias)
  - falls back to the text before a comma when a query like "London, UK"
    returns no exact match
  - raises :class:`GeocodingUnavailable` when the provider is down and no
    stale cached result exists, so endpoints can return a 503 instead of
    pretending the city does not exist

Reverse geocoding fixes:
  - always sends an identifying User-Agent from ``NOMINATIM_USER_AGENT``
  - explicit timeouts
  - retries only transient failures (via http_client)
  - TTL-caches reverse-geocoding results (default 1 hour)
  - rate limited via GEOCODING rate scope (enforced at the route level)
  - falls back to coordinate-based location on failure so the weather
    endpoint still works when Nominatim is unavailable
"""

import ipaddress
import logging
import math
from typing import Any

import httpx

import config
import http_client
from cache import (
    ProviderUnavailable,
    coordinate_key,
    get_geocoding_cache,
)

logger = logging.getLogger("weathergpt.geocoding")

OPEN_METEO_GEO_URL = "https://geocoding-api.open-meteo.com/v1/search"
NOMINATIM_URL = "https://nominatim.openstreetmap.org/reverse"
BIGDATACLOUD_URL = (
    "https://api.bigdatacloud.net/data/reverse-geocode-client"
)
IP_GEOLOCATION_URL = "https://ipwho.is"


class GeocodingUnavailable(Exception):
    """City search provider failed and no stale cached result exists."""


class IPGeolocationUnavailable(Exception):
    """IP-based approximate location lookup failed."""


def _headers() -> dict[str, str]:
    return {"User-Agent": config.NOMINATIM_USER_AGENT}


def normalize_city_query(city: str) -> str:
    if not isinstance(city, str):
        return ""
    return " ".join(city.split())


_ADMIN_SUFFIXES = (
    " municipal corporation",
    " corporation",
    " municipality",
    " municipal council",
    " city council",
    " town council",
    " nagar panchayat",
    " district",
    " metropolitan area",
)


def _clean_place_name(raw: str) -> str:
    """Strip trailing administrative suffixes (e.g. 'Chennai Corporation')."""
    name = raw.strip()
    # Chained names become the head ("Madhyamgram" from "Madhyamgram, Kolkata...")
    name = name.split(",")[0].strip()
    # Drop parenthetical annotations, e.g. "Bengaluru (Bengaluru Urban, ...)"
    paren = name.find("(")
    if paren > 0:
        name = name[:paren].strip()
    lowered = name.lower()
    for suffix in _ADMIN_SUFFIXES:
        if lowered.endswith(suffix):
            shortened = name[: -len(suffix)].strip()
            if shortened:
                name = shortened
                break
    return name


async def search_locations(city: str) -> list[dict[str, Any]]:
    """City -> candidate locations via Open-Meteo geocoding (cached)."""
    query = normalize_city_query(city)
    if not query:
        return []

    cache = get_geocoding_cache()
    key = f"search:{query.lower()}"
    ttl = config.GEOCODING_CACHE_TTL

    async def _fetch() -> list[dict[str, Any]]:
        params = {
            "name": query,
            "count": 5,
            "language": "en",
            "format": "json",
        }
        try:
            response = await http_client.get(
                OPEN_METEO_GEO_URL,
                provider="open-meteo",
                operation="geocoding.search",
                params=params,
                headers=_headers(),
            )
            data = response.json()
        except (http_client.RetryExhausted, httpx.HTTPError, ValueError, TypeError) as exc:
            logger.warning(
                "geocoder provider=open-meteo operation=search error=%s",
                type(exc).__name__,
            )
            raise GeocodingUnavailable("geocoding search failed") from exc

        raw_results = data.get("results") if isinstance(data, dict) else None
        if not isinstance(raw_results, list):
            return []

        locations: list[dict[str, Any]] = []
        for item in raw_results:
            if not isinstance(item, dict):
                continue
            name = item.get("name")
            latitude = item.get("latitude")
            longitude = item.get("longitude")
            if not name or latitude is None or longitude is None:
                continue
            locations.append(
                {
                    "name": name,
                    "latitude": latitude,
                    "longitude": longitude,
                    "country": item.get("country"),
                    "admin1": item.get("admin1"),
                }
            )
        return locations[:5]

    try:
        return await cache.get_or_fetch(key, ttl, _fetch)
    except GeocodingUnavailable:
        stale = await cache.get_stale(key)
        if stale is not None:
            return stale
        raise


async def get_coordinates(city: str) -> dict[str, Any] | None:
    query = normalize_city_query(city)
    if not query:
        return None

    locations = await search_locations(query)
    if not locations and "," in query:
        head = query.split(",", 1)[0].strip()
        if head and head.lower() != query.lower():
            locations = await search_locations(head)
    if not locations:
        return None
    return locations[0]


def _coordinate_fallback(
    latitude: float, longitude: float
) -> dict[str, Any]:
    """Location payload using coordinates when no usable place name exists."""
    return {
        "name": "Your location",
        "latitude": latitude,
        "longitude": longitude,
    }


def _public_ip_or_none(raw_ip: str | None) -> str | None:
    """Return a routable public IP, or None for private/loopback/invalid."""
    if not raw_ip:
        return None
    candidate = raw_ip.strip()
    # Strip IPv6 zone identifiers and IPv4 port suffixes if present.
    if candidate.startswith("[") and "]" in candidate:
        candidate = candidate[1 : candidate.index("]")]
    if candidate.count(":") == 1 and "." in candidate:
        candidate = candidate.split(":", 1)[0]
    try:
        address = ipaddress.ip_address(candidate)
    except ValueError:
        return None
    if (
        address.is_private
        or address.is_loopback
        or address.is_link_local
        or address.is_multicast
        or address.is_reserved
        or address.is_unspecified
    ):
        return None
    return str(address)


async def locate_by_ip(client_ip: str | None = None) -> dict[str, Any]:
    """Estimate a city from the client's public IP (cached, stale fallback).

    Private/loopback/invalid IPs (e.g. local development) query the provider
    without an IP so it uses the server's public egress address.
    """
    target_ip = _public_ip_or_none(client_ip)
    cache = get_geocoding_cache()
    key = f"ip:{target_ip or 'auto'}"
    ttl = config.IP_GEOLOCATION_CACHE_TTL

    async def _fetch() -> dict[str, Any]:
        url = (
            f"{IP_GEOLOCATION_URL}/{target_ip}"
            if target_ip
            else f"{IP_GEOLOCATION_URL}/"
        )
        try:
            response = await http_client.get(
                url,
                provider="ipwho",
                operation="ip_locate",
                headers=_headers(),
            )
            data = response.json()
        except (
            http_client.RetryExhausted,
            httpx.HTTPError,
            ValueError,
            TypeError,
        ) as exc:
            logger.warning(
                "geocoder provider=ipwho operation=ip_locate error=%s",
                type(exc).__name__,
            )
            raise IPGeolocationUnavailable("ip location lookup failed") from exc

        if not isinstance(data, dict) or data.get("success") is False:
            raise IPGeolocationUnavailable("ip location provider rejected query")

        try:
            latitude = float(data.get("latitude"))
            longitude = float(data.get("longitude"))
        except (TypeError, ValueError):
            raise IPGeolocationUnavailable("ip location missing coordinates") from None
        if (
            not math.isfinite(latitude)
            or not math.isfinite(longitude)
            or latitude < -90
            or latitude > 90
            or longitude < -180
            or longitude > 180
        ):
            raise IPGeolocationUnavailable("ip location coordinates out of range")

        name = (
            data.get("city")
            or data.get("region")
            or data.get("country")
            or "Approximate location"
        )
        result: dict[str, Any] = {
            "name": str(name).strip() or "Approximate location",
            "latitude": latitude,
            "longitude": longitude,
            "country": data.get("country") or "",
            "admin1": data.get("region") or "",
            "approximate": True,
        }
        return result

    try:
        return await cache.get_or_fetch(key, ttl, _fetch)
    except IPGeolocationUnavailable:
        stale = await cache.get_stale(key)
        if stale is not None:
            logger.warning(
                "geocoder provider=ipwho stale fallback key=%s", key
            )
            return stale
        raise


async def reverse_geocode(
    latitude: float, longitude: float
) -> dict[str, Any]:
    """Reverse geocode to a place name, cached. Never raises; falls back to
    the original coordinates with a generic label on failure."""
    key = coordinate_key(latitude, longitude)
    cache = get_geocoding_cache()

    async def _fetch() -> dict[str, Any]:
        # 1. Nominatim (fine-grained town/suburb/county names)
        place = await _nominatim_reverse(latitude, longitude)
        if place is not None:
            return place

        # 2. BigDataCloud fallback
        place = await _bigdatacloud_reverse(latitude, longitude)
        if place is not None:
            return place

        # 3. Coordinates-only fallback
        logger.warning(
            "geocoder provider=nominatim,bdc error=unavailable; using coordinate fallback"
        )
        return _coordinate_fallback(latitude, longitude)

    try:
        return await cache.get_or_fetch(
            key, config.GEOCODING_CACHE_TTL, _fetch
        )
    except ProviderUnavailable:
        logger.warning(
            "geocoder provider=nominatim,bdc error=unavailable; using coordinate fallback"
        )
        return _coordinate_fallback(latitude, longitude)


async def _nominatim_reverse(
    latitude: float, longitude: float
) -> dict[str, Any] | None:
    try:
        response = await http_client.get(
            NOMINATIM_URL,
            provider="nominatim",
            operation="reverse",
            params={
                "lat": latitude,
                "lon": longitude,
                "format": "json",
            },
            headers=_headers(),
        )
        data = response.json()
        addr = data.get("address", {})
        location_name = (
            addr.get("city")
            or addr.get("town")
            or addr.get("suburb")
            or addr.get("village")
            or addr.get("municipality")
            or addr.get("county")
            or addr.get("state_district")
        )
        country = addr.get("country", "")

        if location_name:
            clean_name = _clean_place_name(location_name)
            if not clean_name:
                clean_name = _clean_place_name(country)
            return {
                "name": clean_name or location_name.split("-")[0].strip(),
                "country": country,
                "latitude": latitude,
                "longitude": longitude,
            }
    except http_client.RetryExhausted:
        logger.warning("geocoder provider=nominatim error=timeout")
    except Exception as exc:
        logger.warning("geocoder provider=nominatim error=%s", type(exc).__name__)
    return None


async def _bigdatacloud_reverse(
    latitude: float, longitude: float
) -> dict[str, Any] | None:
    try:
        response = await http_client.get(
            BIGDATACLOUD_URL,
            provider="bigdatacloud",
            operation="reverse",
            params={
                "latitude": latitude,
                "longitude": longitude,
                "localityLanguage": "en",
            },
            headers=_headers(),
        )
        data = response.json()
        city_name = (
            data.get("city")
            or data.get("locality")
            or data.get("principalSubdivision")
            or data.get("countryName")
        )
        country = data.get("countryName", "")
        if city_name:
            return {
                "name": city_name,
                "country": country,
                "latitude": latitude,
                "longitude": longitude,
            }
    except http_client.RetryExhausted:
        logger.warning("geocoder provider=bigdatacloud error=timeout")
    except Exception as exc:
        logger.warning("geocoder provider=bigdatacloud error=%s", type(exc).__name__)
    return None
