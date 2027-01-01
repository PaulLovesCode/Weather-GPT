"""Weather answer composition.

Two layers:

1. ``compose_weather_reply`` -- deterministic, data-grounded, unit-aware
   plain-language answers. Always available, no API keys required. Handles
   rain (later today / tomorrow / week), temperature, wind, humidity,
   forecast, and general current-conditions questions.
2. ``generate_weather_response`` -- optionally asks Gemini (then OpenRouter)
   to phrase the answer more naturally using the same grounded data. Any
   provider failure or timeout silently falls back to layer 1.
"""

import asyncio
import json
import logging
from typing import Any

import config
from gemini_utils import generate_gemini_response
from openrouter_utils import complete_with_retry, setup_client
from weather import plain_condition

logger = logging.getLogger("weathergpt.llm")


def normalize_unit(unit: str | None) -> str:
    """Return ``"imperial"`` or ``"metric"`` from a free-form unit value."""
    if not unit:
        return "metric"
    value = str(unit).strip().lower()
    if value in {"imperial", "f", "fahrenheit", "°f", "us"}:
        return "imperial"
    return "metric"


def _is_imperial(unit: str | None) -> bool:
    return normalize_unit(unit) == "imperial"


def _round(value: float) -> int:
    """Round half away from zero so 18.5 -> 19 (not banker's 18)."""
    return int(value + 0.5) if value >= 0 else -int(-value + 0.5)


def _fmt_temp(value: Any, unit: str | None) -> str:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return "unknown"
    if _is_imperial(unit):
        return f"{_round(number * 9 / 5 + 32)}°F"
    return f"{_round(number)}°C"


def _fmt_wind(value: Any, unit: str | None) -> str:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return "unknown"
    if _is_imperial(unit):
        return f"{_round(number * 0.621371)} mph"
    return f"{_round(number)} km/h"


_COMPASS = (
    "north",
    "north-east",
    "east",
    "south-east",
    "south",
    "south-west",
    "west",
    "north-west",
)


def _wind_direction_word(degrees: Any) -> str | None:
    try:
        value = float(degrees) % 360
    except (TypeError, ValueError):
        return None
    return _COMPASS[int((value + 22.5) // 45) % 8]


def _as_float(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number != number:  # NaN
        return None
    return number


def _as_int(value: Any) -> int | None:
    number = _as_float(value)
    if number is None:
        return None
    return int(round(number))


def _first(items: Any, index: int = 0) -> dict[str, Any]:
    if not isinstance(items, list) or index >= len(items):
        return {}
    item = items[index]
    return item if isinstance(item, dict) else {}


def _hour_label(hour: dict[str, Any]) -> str:
    raw = hour.get("raw_time") or hour.get("time") or ""
    if isinstance(raw, str) and "T" in raw:
        time_part = raw.split("T", 1)[1][:5]
        try:
            hh, mm = time_part.split(":")
            hour_num = int(hh)
            suffix = "AM" if hour_num < 12 else "PM"
            display = hour_num % 12 or 12
            return f"{display}:{mm} {suffix}" if mm != "00" else f"{display} {suffix}"
        except ValueError:
            pass
    return str(raw)


def _next_hours(hourly_data: Any, count: int = 12) -> list[dict[str, Any]]:
    if not isinstance(hourly_data, list):
        return []
    return [h for h in hourly_data[:count] if isinstance(h, dict)]


def _day_label(day: dict[str, Any], index: int) -> str:
    date = day.get("date")
    if isinstance(date, str) and len(date) >= 10:
        from datetime import date as _date

        try:
            parsed = _date.fromisoformat(date[:10])
            if index == 0:
                return "Today"
            if index == 1:
                return "Tomorrow"
            return parsed.strftime("%A")
        except ValueError:
            pass
    if index == 0:
        return "Today"
    if index == 1:
        return "Tomorrow"
    return f"Day {index + 1}"


def _condition(day: dict[str, Any], fallback: str = "") -> str:
    return plain_condition(day.get("condition") or fallback)


def _advice_for(
    feels_like: float | None,
    rain_chance: int | None,
    condition: str,
    humidity: int | None,
    wind_speed: float | None,
) -> str:
    tips: list[str] = []
    if rain_chance is not None and rain_chance >= 40:
        tips.append("take an umbrella")
    weather_text = (condition or "").lower()
    if any(word in weather_text for word in ("rain", "drizzle", "shower")):
        if "take an umbrella" not in tips:
            tips.append("take an umbrella")
    if feels_like is not None:
        if feels_like <= 5:
            tips.append("wear a warm coat")
        elif feels_like <= 12:
            tips.append("bring a jacket")
        elif feels_like >= 28:
            tips.append("stay hydrated and keep to the shade")
    if humidity is not None and humidity >= 80 and feels_like is not None and feels_like >= 24:
        tips.append("it will feel muggy")
    if wind_speed is not None and wind_speed >= 35:
        tips.append("watch out for strong gusts")
    if not tips:
        return "It looks like a comfortable day to be outside."
    if len(tips) == 1:
        return f"A good idea to {tips[0]}."
    return "A good idea to " + ", ".join(tips[:-1]) + f", and {tips[-1]}."


def _current_sentence(
    name: str,
    weather: dict[str, Any],
    unit: str | None,
) -> str:
    temp = _fmt_temp(weather.get("temperature"), unit)
    condition = plain_condition(weather.get("condition")) or "dry conditions"
    parts = [f"Right now in {name} it's {temp} with {condition.lower()}"]
    feels = _as_float(weather.get("feels_like"))
    if feels is not None:
        parts.append(f" (feels like {_fmt_temp(feels, unit)})")
    return "".join(parts) + "."


def _today_sentence(
    today: dict[str, Any],
    unit: str | None,
) -> str:
    if not today:
        return ""
    high = _fmt_temp(today.get("temperature_max"), unit)
    low = _fmt_temp(today.get("temperature_min"), unit)
    parts = [f"Today's high is {high} and the low is {low}"]
    chance = _as_int(today.get("rain_probability"))
    if chance is not None:
        parts.append(f" with a {chance}% chance of rain")
    return "".join(parts) + "."


def _rain_reply(
    name: str,
    weather: dict[str, Any],
    forecast: list[dict[str, Any]],
    hourly: list[dict[str, Any]],
    time_period: str,
    unit: str | None,
) -> str:
    today = _first(forecast, 0)
    tomorrow = _first(forecast, 1)

    if time_period == "tomorrow" and tomorrow:
        chance = _as_int(tomorrow.get("rain_probability")) or 0
        condition = _condition(tomorrow, "dry")
        if chance >= 50 or any(
            w in condition.lower() for w in ("rain", "drizzle", "shower")
        ):
            return (
                f"Yes, rain is likely in {name} tomorrow — about a {chance}% "
                f"chance with {condition.lower()}. Take an umbrella."
            )
        if chance >= 20:
            return (
                f"There's a small chance of rain in {name} tomorrow "
                f"({chance}%). Worth packing an umbrella just in case."
            )
        return (
            f"No rain is expected in {name} tomorrow "
            f"(chance around {chance}%). It should stay dry."
        )

    if time_period == "next_7_days":
        wet_days = [
            day
            for day in forecast
            if (_as_int(day.get("rain_probability")) or 0) >= 40
            or (_as_float(day.get("precipitation")) or 0) >= 0.5
            or any(
                w in (_condition(day) or "").lower()
                for w in ("rain", "drizzle", "shower")
            )
        ]
        if wet_days:
            labels = []
            for day in wet_days[:4]:
                try:
                    index = forecast.index(day)
                except ValueError:
                    index = 0
                chance = _as_int(day.get("rain_probability"))
                suffix = f" ({chance}%)" if chance is not None else ""
                labels.append(f"{_day_label(day, index)}{suffix}")
            return (
                f"Rain is likely on {len(wet_days)} of the next "
                f"{len(forecast)} days in {name}: {', '.join(labels)}. "
                "Keep an umbrella handy on those days."
            )
        return (
            f"The next {len(forecast) or 7} days in {name} look mostly dry — "
            "no significant rain is expected."
        )

    # today / now
    upcoming = _next_hours(hourly)
    peak_hour: dict[str, Any] = {}
    peak_chance = -1
    wet_hours = 0
    for hour in upcoming:
        chance = _as_int(hour.get("rain_probability"))
        if chance is not None and chance > peak_chance:
            peak_chance = chance
            peak_hour = hour
        if chance is not None and chance >= 40:
            wet_hours += 1

    today_chance = _as_int(today.get("rain_probability"))
    today_amount = _as_float(today.get("precipitation")) or 0.0
    overall_chance = max(
        value
        for value in (
            peak_chance if peak_hour else None,
            today_chance,
        )
        if value is not None
    ) if (peak_hour or today_chance is not None) else None
    peak_chance = peak_chance if peak_hour else -1

    current_cond = plain_condition(weather.get("condition")) or ""
    raining_now = any(
        w in current_cond.lower() for w in ("rain", "drizzle", "shower")
    )
    current_precip = _as_float(weather.get("precipitation")) or 0.0

    if (
        raining_now
        or current_precip > 0
        or (overall_chance is not None and overall_chance >= 50)
        or today_amount >= 0.5
    ):
        lead = f"Yes, rain is likely in {name} today"
        if current_cond:
            lead += f" — it's currently {current_cond.lower()}"
        lead += "."
        details: list[str] = []
        if peak_hour and peak_chance >= 0:
            detail = (
                f"The chance of rain peaks around "
                f"{_hour_label(peak_hour)} at {peak_chance}%"
            )
            if today_chance is not None and today_chance > peak_chance:
                detail += f" (today's overall chance is {today_chance}%)"
            details.append(detail)
        elif today_chance is not None:
            details.append(f"The chance of rain is about {today_chance}% today")
        if wet_hours:
            details.append(f"{wet_hours} of the next {len(upcoming)} hours look wet")
        return lead + (" " + ". ".join(details) + "." if details else "") + (
            " Take an umbrella."
        )

    if peak_chance >= 20 or (today_chance is not None and today_chance >= 20):
        detail = (
            f"chance around {peak_chance}% around {_hour_label(peak_hour)}"
            if peak_hour and peak_chance >= 20
            else f"chance around {today_chance}%"
        )
        return (
            f"There's only a small chance of rain in {name} today "
            f"({detail}). Worth packing an umbrella just in case."
        )

    return (
        f"No rain is expected in {name} today — it looks dry. "
        "You shouldn't need an umbrella."
    )


def _temperature_reply(
    name: str,
    weather: dict[str, Any],
    forecast: list[dict[str, Any]],
    time_period: str,
    unit: str | None,
) -> str:
    sentences: list[str] = []
    if weather:
        sentences.append(_current_sentence(name, weather, unit))
    if time_period == "tomorrow":
        tomorrow = _first(forecast, 1)
        if tomorrow:
            condition = _condition(tomorrow, "dry")
            sentences.append(
                f"Tomorrow in {name} expect a high of "
                f"{_fmt_temp(tomorrow.get('temperature_max'), unit)} and a low of "
                f"{_fmt_temp(tomorrow.get('temperature_min'), unit)} with "
                f"{condition.lower()}."
            )
    else:
        today = _first(forecast, 0)
        if today:
            sentences.append(_today_sentence(today, unit))
    if not sentences:
        return f"I don't have temperature data for {name} right now."
    feels = _as_float(weather.get("feels_like"))
    high = _as_float(_first(forecast, 0).get("temperature_max"))
    return " ".join(sentences) + " " + _advice_for(
        feels if feels is not None else high,
        _as_int(_first(forecast, 0).get("rain_probability")),
        plain_condition(weather.get("condition")) or "",
        _as_int(weather.get("humidity")),
        _as_float(weather.get("wind_speed")),
    )


def _wind_reply(
    name: str,
    weather: dict[str, Any],
    forecast: list[dict[str, Any]],
    unit: str | None,
) -> str:
    speed = _as_float(weather.get("wind_speed"))
    if speed is None:
        return f"I don't have wind data for {name} right now."
    direction = _wind_direction_word(weather.get("wind_direction"))
    direction_text = f" from the {direction}" if direction else ""
    reply = f"Wind in {name} is around {_fmt_wind(speed, unit)}{direction_text}"
    today = _first(forecast, 0)
    max_speed = _as_float(today.get("wind_speed_max"))
    if max_speed is not None:
        reply += f", with gusts up to about {_fmt_wind(max_speed, unit)} today"
    reply += "."
    if speed >= 35 or (max_speed is not None and max_speed >= 45):
        reply += " It's windy enough to hold onto loose items."
    elif speed >= 20:
        reply += " It's a noticeable breeze."
    else:
        reply += " It's fairly calm."
    return reply


def _humidity_reply(
    name: str,
    weather: dict[str, Any],
) -> str:
    humidity = _as_int(weather.get("humidity"))
    if humidity is None:
        return f"I don't have humidity data for {name} right now."
    if humidity >= 80:
        descriptor = "very humid"
    elif humidity >= 60:
        descriptor = "fairly humid"
    elif humidity >= 40:
        descriptor = "comfortable"
    else:
        descriptor = "dry"
    return f"Humidity in {name} is {humidity}% — {descriptor}."


def _forecast_reply(
    name: str,
    forecast: list[dict[str, Any]],
    time_period: str,
    unit: str | None,
) -> str:
    if not forecast:
        return f"I don't have a forecast for {name} right now."
    if time_period == "tomorrow" and len(forecast) > 1:
        day = forecast[1]
        return (
            f"Tomorrow in {name}: {_condition(day, 'dry')}, high of "
            f"{_fmt_temp(day.get('temperature_max'), unit)} and low of "
            f"{_fmt_temp(day.get('temperature_min'), unit)}, with a "
            f"{_as_int(day.get('rain_probability')) or 0}% chance of rain."
        )
    days = forecast[:7]
    parts = []
    for i, day in enumerate(days):
        chance = _as_int(day.get("rain_probability"))
        chance_text = f", {chance}% rain" if chance is not None else ""
        parts.append(
            f"{_day_label(day, i)}: {_condition(day, 'dry').lower()}, "
            f"{_fmt_temp(day.get('temperature_max'), unit)}/"
            f"{_fmt_temp(day.get('temperature_min'), unit)}{chance_text}"
        )
    return f"{len(days)}-day outlook for {name}: " + "; ".join(parts) + "."


def compose_weather_reply(
    location_name: str,
    weather_data: dict[str, Any] | None,
    forecast_data: list[dict[str, Any]] | None,
    hourly_data: list[dict[str, Any]] | None = None,
    request_type: str = "general",
    time_period: str = "today",
    unit: str | None = "metric",
) -> str:
    """Build a grounded plain-language reply without any LLM."""
    name = (location_name or "your location").strip() or "your location"
    weather = weather_data if isinstance(weather_data, dict) else {}
    forecast = (
        [d for d in forecast_data if isinstance(d, dict)]
        if isinstance(forecast_data, list)
        else []
    )
    hourly = _next_hours(hourly_data)

    if not weather and not forecast:
        return (
            f"I couldn't get weather data for {name} right now. "
            "Please try again in a moment."
        )

    if request_type == "rain":
        return _rain_reply(name, weather, forecast, hourly, time_period, unit)
    if request_type == "wind":
        return _wind_reply(name, weather, forecast, unit)
    if request_type == "humidity":
        return _humidity_reply(name, weather)
    if request_type == "temperature":
        return _temperature_reply(name, weather, forecast, time_period, unit)
    if request_type == "forecast" or time_period in {"next_7_days", "tomorrow"}:
        if time_period == "tomorrow" and len(forecast) > 1:
            lead = _current_sentence(name, weather, unit) if weather else ""
            tomorrow = _forecast_reply(name, forecast, "tomorrow", unit)
            return f"{lead} {tomorrow}".strip()
        if time_period == "next_7_days":
            lead = _current_sentence(name, weather, unit) if weather else ""
            outlook = _forecast_reply(name, forecast, time_period, unit)
            return f"{lead} {outlook}".strip()
        return _forecast_reply(name, forecast, time_period, unit)

    # current_weather / general
    if not weather:
        return _forecast_reply(name, forecast, time_period, unit)
    sentences = [_current_sentence(name, weather, unit)]
    today = _first(forecast, 0)
    if today:
        sentences.append(_today_sentence(today, unit))
    sentences.append(
        _advice_for(
            _as_float(weather.get("feels_like")),
            _as_int(today.get("rain_probability")),
            plain_condition(weather.get("condition")) or "",
            _as_int(weather.get("humidity")),
            _as_float(weather.get("wind_speed")),
        )
    )
    return " ".join(sentences)


def _trim_payload(
    weather_data: dict[str, Any],
    forecast_data: list[dict[str, Any]],
    hourly_data: list[dict[str, Any]],
) -> dict[str, Any]:
    return {
        "current": weather_data,
        "daily": forecast_data[:7] if isinstance(forecast_data, list) else [],
        "hourly_next_12h": _next_hours(hourly_data, 12),
    }


def _build_prompt(
    user_message: str,
    location_name: str,
    weather_data: dict[str, Any],
    forecast_data: list[dict[str, Any]],
    hourly_data: list[dict[str, Any]],
    unit: str | None,
    history: list[str] | None,
    request_type: str,
    time_period: str,
) -> str:
    imperial = _is_imperial(unit)
    unit_instruction = (
        "Use Fahrenheit (°F) for temperatures and mph for wind speeds."
        if imperial
        else "Use Celsius (°C) for temperatures and km/h for wind speeds."
    )
    payload = json.dumps(
        _trim_payload(weather_data, forecast_data, hourly_data),
        ensure_ascii=False,
        default=str,
    )
    history_lines = ""
    if history:
        recent = [str(line).strip() for line in history[-6:] if str(line).strip()]
        if recent:
            history_lines = "Recent conversation:\n" + "\n".join(
                f"- {line}" for line in recent
            ) + "\n"
    return (
        "You are WeatherGPT, a friendly weather assistant for a global app. "
        "Answer the user's question using ONLY the weather data below.\n\n"
        f"Location: {location_name}\n"
        f"Detected topic: {request_type}; time period: {time_period}\n"
        f"{history_lines}"
        f"User asked: {user_message}\n\n"
        f"WEATHER DATA (JSON):\n{payload}\n\n"
        "Style:\n"
        "- Lead with a one-line direct answer, then 1-3 useful supporting details.\n"
        "- Write in plain, conversational language. No bullet lists, markdown, "
        "or tables.\n"
        f"- {unit_instruction} Always include the unit when giving a number.\n"
        "- Never invent data that is not present. If data is missing, say so.\n"
        "- Do not describe this data as an official weather warning.\n"
        "- Keep it to 2-5 short sentences."
    )


async def _call_llm(
    prompt: str,
    history: list[str] | None,
) -> str | None:
    if config.usable_api_key("GEMINI_API_KEY"):
        try:
            result = await asyncio.wait_for(
                generate_gemini_response(
                    prompt,
                    system_instruction=(
                        "You are WeatherGPT, a concise and friendly global "
                        "weather assistant. Ground every claim in the supplied "
                        "weather data."
                    ),
                    temperature=0.3,
                    max_output_tokens=350,
                ),
                timeout=config.GEMINI_TIMEOUT,
            )
            if result and result.strip():
                return result.strip()
        except Exception as exc:
            logger.warning(
                "Gemini chat completion failed: %s", type(exc).__name__
            )

    if config.usable_api_key("OPENROUTER_API_KEY"):
        try:
            client = setup_client()
            if client is None:
                return None
            messages = [
                {
                    "role": "system",
                    "content": (
                        "You are WeatherGPT, a concise and friendly global "
                        "weather assistant. Ground every claim in the supplied "
                        "weather data."
                    ),
                },
                {"role": "user", "content": prompt},
            ]
            ok, result = await asyncio.wait_for(
                complete_with_retry(
                    client,
                    models=config.OPENROUTER_MODELS,
                    messages=messages,
                    temperature=0.3,
                    max_tokens=350,
                ),
                timeout=config.OPENROUTER_TIMEOUT,
            )
            if ok and result and result.strip():
                return result.strip()
            logger.warning("OpenRouter chat completion failed")
        except Exception as exc:
            logger.warning(
                "OpenRouter chat completion failed: %s", type(exc).__name__
            )
    return None


async def generate_weather_response(
    user_message: str,
    weather_data: dict[str, Any],
    forecast_data: list[dict[str, Any]],
    hourly_data: list[dict[str, Any]] | None = None,
    location_name: str = "",
    unit: str | None = "metric",
    history: list[str] | None = None,
    request_type: str = "general",
    time_period: str = "today",
) -> str:
    """Return a natural-language weather reply, always grounded in data."""
    fallback = compose_weather_reply(
        location_name=location_name,
        weather_data=weather_data,
        forecast_data=forecast_data,
        hourly_data=hourly_data,
        request_type=request_type,
        time_period=time_period,
        unit=unit,
    )

    if not (
        config.usable_api_key("GEMINI_API_KEY")
        or config.usable_api_key("OPENROUTER_API_KEY")
    ):
        return fallback

    prompt = _build_prompt(
        user_message=user_message,
        location_name=location_name or "the requested location",
        weather_data=weather_data,
        forecast_data=forecast_data,
        hourly_data=hourly_data or [],
        unit=unit,
        history=history,
        request_type=request_type,
        time_period=time_period,
    )
    try:
        reply = await asyncio.wait_for(
            _call_llm(prompt, history),
            timeout=config.LLM_TOTAL_TIMEOUT,
        )
    except Exception as exc:
        logger.warning(
            "LLM chat response failed: %s; using grounded fallback",
            type(exc).__name__,
        )
        return fallback

    return reply or fallback
