"""Natural-language weather question understanding.

A deterministic parser runs first and handles common questions without any
API keys. When no city can be found in the message, an optional LLM pass
(Gemini -> OpenRouter) may fill in the location/topic; failures always fall
back to the deterministic result.
"""

import asyncio
import json
import logging
import re
from typing import Literal, Optional

from pydantic import BaseModel

import config
from gemini_utils import generate_gemini_response
from openrouter_utils import complete_with_retry, setup_client

logger = logging.getLogger("weathergpt.intent")


class WeatherIntent(BaseModel):
    location: Optional[str] = None

    request_type: Literal[
        "current_weather",
        "forecast",
        "rain",
        "temperature",
        "humidity",
        "wind",
        "general",
    ] = "general"

    time_period: Literal[
        "now",
        "today",
        "tomorrow",
        "next_7_days",
        "unknown",
    ] = "today"


_RAIN_RE = re.compile(
    r"\b(?:rain|raining|rainy|umbrella|showers?|drizzle|precipitation|"
    r"wet|downpour|snow|snowing|sleet)\b",
    re.IGNORECASE,
)
_WIND_RE = re.compile(r"\b(?:wind|windy|winds|breeze|gusts?)\b", re.IGNORECASE)
_HUMIDITY_RE = re.compile(r"\b(?:humidity|humid|muggy)\b", re.IGNORECASE)
_TEMP_RE = re.compile(
    r"\b(?:temperature|temperatures|hot|hotter|cold|colder|warm|warmer|"
    r"cool|cooler|degrees|feels like|freezing|chilly)\b",
    re.IGNORECASE,
)
_FORECAST_RE = re.compile(
    r"\b(?:forecast|outlook|week|weekend|tomorrow|days ahead|coming days)\b"
    r"|\bnext\s+(?:\d+|few|three|four|five|six|seven)\s+days?\b",
    re.IGNORECASE,
)
_CURRENT_RE = re.compile(
    r"\b(?:weather|conditions?|outside|climate)\b|\bhow(?:'s| is) it\b",
    re.IGNORECASE,
)

_NEXT_DAYS_RE = re.compile(
    r"\b(?:next\s+(?:[3-7]|three|four|five|six|seven|few)\s+days?|"
    r"next\s+week|next\s+weekend|this\s+week|coming\s+days|"
    r"days?\s+ahead|weekend)\b|\b(?:[3-7]|three|four|five|six|seven)[\s-]*day\b",
    re.IGNORECASE,
)

_STOP_PATTERN = re.compile(
    r"\b(?:"
    r"right\s+now|currently|today|tonight|tomorrow|"
    r"later(?:\s+today|\s+tonight|\s+on)?|"
    r"this\s+(?:morning|afternoon|evening|week|weekend)|"
    r"the\s+next|next\s+(?:\d+|few|three|four|five|six|seven|couple)"
    r"(?:\s+of)?\s*(?:days?|weeks?)?|"
    r"next\s+(?:week|weekend)|coming\s+(?:days|week)|"
    r"for\s+(?:today|tomorrow|tonight|the\s+next|the\s+weekend|this\s+week)|"
    r"on\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|"
    r"morning|afternoon|evening|night|weekend|week|"
    r"please|thanks?|thank\s+you"
    r")\b.*$",
    re.IGNORECASE,
)

_LOCATION_PATTERNS = [
    re.compile(r"\b(?:what|how)\s+about\s+([^?!;]+)", re.IGNORECASE),
    re.compile(
        r"\b(?:weather|forecast|conditions?|climate)\s+(?:of|for)\s+([^?!;]+)",
        re.IGNORECASE,
    ),
    re.compile(r"\b(?:in|at|near|around|for)\s+([^?!;]+)", re.IGNORECASE),
]

_LOCATION_BLOCKLIST = {
    "",
    "the",
    "a",
    "an",
    "here",
    "there",
    "home",
    "my area",
    "the area",
    "this area",
    "my location",
    "current location",
    "the moment",
    "outside",
    "outdoor sports",
    "outdoor",
    "outdoors",
    "sports",
    "sport",
    "a run",
    "running",
    "a walk",
    "walking",
    "hiking",
    "a hike",
    "cycling",
    "a bike ride",
    "the gym",
    "work",
    "school",
    "commute",
    "travel",
    "a picnic",
    "picnic",
    "the beach",
    "the park",
}


def _detect_time_period(text: str) -> str:
    if _NEXT_DAYS_RE.search(text):
        return "next_7_days"
    if "tomorrow" in text:
        return "tomorrow"
    if re.search(r"\b(?:right now|currently|now|at the moment)\b", text):
        return "now"
    return "today"


def _detect_request_type(text: str, time_period: str) -> str:
    if _RAIN_RE.search(text):
        return "rain"
    if _WIND_RE.search(text):
        return "wind"
    if _HUMIDITY_RE.search(text):
        return "humidity"
    if _TEMP_RE.search(text):
        return "temperature"
    if _FORECAST_RE.search(text) or time_period in {"tomorrow", "next_7_days"}:
        return "forecast"
    if _CURRENT_RE.search(text):
        return "current_weather"
    return "general"


def _clean_location_candidate(raw: str) -> str | None:
    text = raw.strip(" \t\n\r\"'")
    text = re.sub(r"[?!;]+.*$", "", text)
    text = _STOP_PATTERN.sub("", text)
    text = text.strip(" \t\n\r,.;:!?-–—")
    text = re.sub(r"\s+(?:for|in|at|on|of|with|and|or|to)$", "", text, flags=re.IGNORECASE)
    text = re.sub(r"\s{2,}", " ", text).strip(" ,.;:!?-–—")
    if not text or len(text) > 60:
        return None
    lowered = text.lower()
    if lowered in _LOCATION_BLOCKLIST:
        return None
    return text


def parse_intent(message: str) -> WeatherIntent:
    """Deterministic intent extraction (no network, no API keys)."""
    text = " ".join(message.strip().split())
    if not text:
        return WeatherIntent()

    time_period = _detect_time_period(text)
    request_type = _detect_request_type(text, time_period)

    candidates: list[tuple[int, str]] = []
    for pattern in _LOCATION_PATTERNS:
        for match in pattern.finditer(text):
            candidates.append((match.start(), match.group(1)))
    candidates.sort(key=lambda item: item[0])

    location: Optional[str] = None
    for _, raw in candidates:
        cleaned = _clean_location_candidate(raw)
        if cleaned:
            location = cleaned
            break

    return WeatherIntent(
        location=location,
        request_type=request_type,
        time_period=time_period,
    )


def _llm_available() -> bool:
    return bool(
        config.usable_api_key("GEMINI_API_KEY")
        or config.usable_api_key("OPENROUTER_API_KEY")
    )


def _extract_json_intent(text: str) -> WeatherIntent | None:
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```[a-zA-Z]*\n?", "", cleaned)
        cleaned = re.sub(r"\n?```$", "", cleaned).strip()
    try:
        data = json.loads(cleaned)
        return WeatherIntent.model_validate(data)
    except Exception as exc:
        logger.warning("Intent JSON parsing fallback: %s", type(exc).__name__)
        loc_match = re.search(r'"location"\s*:\s*"([^"]+)"', cleaned)
        if loc_match:
            return WeatherIntent(location=loc_match.group(1))
        return None


async def _llm_extract_intent(user_message: str) -> WeatherIntent | None:
    system_instruction = (
        "You are an intent parser for a global weather app. Extract a JSON "
        "object containing keys:\n"
        '1. "location": City/place name or null if no location is mentioned.\n'
        '2. "request_type": one of ["current_weather", "forecast", "rain", '
        '"temperature", "humidity", "wind", "general"].\n'
        '3. "time_period": one of ["now", "today", "tomorrow", "next_7_days", '
        '"unknown"].\n'
        "Return strictly valid JSON only. Do not add explanations or formatting."
    )
    prompt = f'User query: "{user_message}"'
    timeout = config.INTENT_LLM_TIMEOUT
    result: Optional[str] = None

    if config.usable_api_key("GEMINI_API_KEY"):
        try:
            result = await asyncio.wait_for(
                generate_gemini_response(
                    prompt,
                    system_instruction=system_instruction,
                    json_mode=True,
                    temperature=0.0,
                    max_output_tokens=300,
                ),
                timeout=timeout,
            )
        except Exception as exc:
            logger.warning(
                "Gemini intent extraction failed: %s", type(exc).__name__
            )

    if not result and config.usable_api_key("OPENROUTER_API_KEY"):
        try:
            client = setup_client()
            ok, res = await asyncio.wait_for(
                complete_with_retry(
                    client,
                    models=config.OPENROUTER_MODELS,
                    messages=[
                        {"role": "system", "content": system_instruction},
                        {"role": "user", "content": prompt},
                    ],
                    temperature=0,
                    max_tokens=300,
                ),
                timeout=timeout,
            )
            if ok:
                result = res
        except Exception as exc:
            logger.warning(
                "OpenRouter intent extraction failed: %s", type(exc).__name__
            )

    if not result:
        return None
    return _extract_json_intent(result)


async def understand_weather_question(
    user_message: str,
) -> WeatherIntent:
    deterministic = parse_intent(user_message)
    if deterministic.location:
        return deterministic
    if not _llm_available():
        return deterministic

    try:
        llm_intent = await _llm_extract_intent(user_message)
    except Exception as exc:
        logger.warning(
            "Intent LLM fallback failed: %s", type(exc).__name__
        )
        return deterministic

    if llm_intent is None:
        return deterministic
    if llm_intent.location:
        return llm_intent

    # Keep deterministic topic/time unless the LLM added useful detail.
    request_type = deterministic.request_type
    if request_type == "general" and llm_intent.request_type != "general":
        request_type = llm_intent.request_type
    time_period = deterministic.time_period
    if time_period == "today" and llm_intent.time_period not in {"today", "unknown"}:
        time_period = llm_intent.time_period
    return WeatherIntent(
        location=None,
        request_type=request_type,
        time_period=time_period,
    )
