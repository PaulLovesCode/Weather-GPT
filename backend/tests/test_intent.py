import pytest

import intent


@pytest.mark.parametrize(
    "message,location,request_type,time_period",
    [
        (
            "Will it rain in London today?",
            "London",
            "rain",
            "today",
        ),
        (
            "What will the weather be like for the next 3 days?",
            None,
            "forecast",
            "next_7_days",
        ),
        ("What should I wear today?", None, "general", "today"),
        ("Is it a good day for outdoor sports?", None, "general", "today"),
        (
            "What's the weather in New York right now?",
            "New York",
            "current_weather",
            "now",
        ),
        (
            "How windy is it in San Francisco tomorrow?",
            "San Francisco",
            "wind",
            "tomorrow",
        ),
        ("What about Paris?", "Paris", "general", "today"),
        ("Will it rain in the morning?", None, "rain", "today"),
        ("What is the humidity in Dubai?", "Dubai", "humidity", "today"),
        ("What's the temperature in Tokyo?", "Tokyo", "temperature", "today"),
        ("Chance of rain in Tokyo?", "Tokyo", "rain", "today"),
        (
            "What's the weather like in London, UK?",
            "London, UK",
            "current_weather",
            "today",
        ),
        (
            "Weather in Los Angeles for tomorrow",
            "Los Angeles",
            "forecast",
            "tomorrow",
        ),
        (
            "Give me the 7-day forecast for Berlin",
            "Berlin",
            "forecast",
            "next_7_days",
        ),
        ("tell me a joke", None, "general", "today"),
        (
            "What is the weather in New York today?",
            "New York",
            "current_weather",
            "today",
        ),
    ],
)
def test_parse_intent_deterministic(message, location, request_type, time_period):
    parsed = intent.parse_intent(message)
    assert parsed.location == location
    assert parsed.request_type == request_type
    assert parsed.time_period == time_period


async def test_understand_skips_llm_when_deterministic_location_found(monkeypatch):
    async def fail_if_called(*args, **kwargs):
        raise AssertionError("LLM should not be called when a city is parsed")

    monkeypatch.setattr(intent, "_llm_available", lambda: True)
    monkeypatch.setattr(intent, "_llm_extract_intent", fail_if_called)

    result = await intent.understand_weather_question(
        "Will it rain in London today?"
    )
    assert result.location == "London"
    assert result.request_type == "rain"


async def test_understand_falls_back_to_deterministic_without_keys(monkeypatch):
    monkeypatch.setattr(intent, "_llm_available", lambda: False)
    result = await intent.understand_weather_question(
        "What will the weather be like for the next 3 days?"
    )
    assert result.location is None
    assert result.request_type == "forecast"
    assert result.time_period == "next_7_days"


async def test_understand_uses_llm_location_when_missing(monkeypatch):
    async def fake_llm(message):
        return intent.WeatherIntent(
            location="Tokyo",
            request_type="rain",
            time_period="tomorrow",
        )

    monkeypatch.setattr(intent, "_llm_available", lambda: True)
    monkeypatch.setattr(intent, "_llm_extract_intent", fake_llm)

    result = await intent.understand_weather_question("Any rain there tomorrow?")
    assert result.location == "Tokyo"
    assert result.request_type == "rain"
    assert result.time_period == "tomorrow"


async def test_understand_ignores_llm_failures(monkeypatch):
    async def failing_llm(message):
        raise RuntimeError("provider down")

    monkeypatch.setattr(intent, "_llm_available", lambda: True)
    monkeypatch.setattr(intent, "_llm_extract_intent", failing_llm)

    result = await intent.understand_weather_question("What about the weekend?")
    assert result.location is None
    assert result.request_type in {"general", "forecast"}
