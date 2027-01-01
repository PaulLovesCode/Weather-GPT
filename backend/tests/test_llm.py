import config
import llm


def sample_weather():
    return {
        "temperature": 4.2,
        "feels_like": 1.8,
        "humidity": 82,
        "precipitation": 0.4,
        "wind_speed": 18.5,
        "wind_direction": 225,
        "condition": "Slight rain",
    }


def sample_forecast():
    return [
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
        {
            "date": "2026-01-03",
            "temperature_max": 7.0,
            "temperature_min": 0.0,
            "precipitation": 1.0,
            "rain_probability": 60,
            "wind_speed_max": 20.0,
            "condition": "Moderate rain",
        },
    ]


def sample_hourly():
    return [
        {
            "time": "12:00",
            "raw_time": "2026-01-01T12:00",
            "temperature": 4.2,
            "rain_probability": 30,
            "condition": "Slight rain",
            "wind_speed": 18.5,
        },
        {
            "time": "13:00",
            "raw_time": "2026-01-01T13:00",
            "temperature": 4.8,
            "rain_probability": 55,
            "condition": "Moderate rain",
            "wind_speed": 19.0,
        },
        {
            "time": "14:00",
            "raw_time": "2026-01-01T14:00",
            "temperature": 5.1,
            "rain_probability": 70,
            "condition": "Moderate rain",
            "wind_speed": 20.0,
        },
    ]


def test_rain_reply_uses_hourly_data_and_mentions_peak():
    reply = llm.compose_weather_reply(
        "London",
        sample_weather(),
        sample_forecast(),
        sample_hourly(),
        request_type="rain",
        time_period="today",
    )
    lowered = reply.lower()
    assert "rain is likely" in lowered
    assert "70%" in reply
    assert "2 PM" in reply
    assert "umbrella" in lowered


def test_rain_reply_dry_day():
    forecast = [
        {
            "date": "2026-01-01",
            "temperature_max": 20.0,
            "temperature_min": 10.0,
            "precipitation": 0.0,
            "rain_probability": 5,
            "condition": "Clear sky",
        }
    ]
    weather = {
        "temperature": 18.0,
        "condition": "Clear sky",
        "precipitation": 0.0,
    }
    reply = llm.compose_weather_reply(
        "Madrid",
        weather,
        forecast,
        [],
        request_type="rain",
        time_period="today",
    )
    assert "no rain" in reply.lower()
    assert "umbrella" in reply.lower()


def test_rain_reply_tomorrow_and_week():
    tomorrow = llm.compose_weather_reply(
        "London",
        sample_weather(),
        sample_forecast(),
        sample_hourly(),
        request_type="rain",
        time_period="tomorrow",
    )
    assert "tomorrow" in tomorrow.lower()
    assert "10%" in tomorrow

    week = llm.compose_weather_reply(
        "London",
        sample_weather(),
        sample_forecast(),
        sample_hourly(),
        request_type="rain",
        time_period="next_7_days",
    )
    assert "Today" in week or "Tomorrow" in week
    assert "umbrella" in week.lower()


def test_forecast_reply_lists_days():
    reply = llm.compose_weather_reply(
        "London",
        sample_weather(),
        sample_forecast(),
        sample_hourly(),
        request_type="forecast",
        time_period="next_7_days",
    )
    assert "3-day outlook" in reply
    assert "Today" in reply
    assert "Tomorrow" in reply


def test_temperature_reply_metric_and_imperial():
    metric = llm.compose_weather_reply(
        "London",
        sample_weather(),
        sample_forecast(),
        request_type="temperature",
        unit="metric",
    )
    assert "4°C" in metric
    assert "6°C" in metric

    imperial = llm.compose_weather_reply(
        "London",
        sample_weather(),
        sample_forecast(),
        request_type="temperature",
        unit="imperial",
    )
    assert "40°F" in imperial
    assert "°C" not in imperial


def test_wind_humidity_and_general_replies():
    wind = llm.compose_weather_reply(
        "London",
        sample_weather(),
        sample_forecast(),
        request_type="wind",
        unit="metric",
    )
    assert "19 km/h" in wind
    assert "south-west" in wind

    imperial_wind = llm.compose_weather_reply(
        "London",
        sample_weather(),
        sample_forecast(),
        request_type="wind",
        unit="imperial",
    )
    assert "11 mph" in imperial_wind

    humidity = llm.compose_weather_reply(
        "London", sample_weather(), [], request_type="humidity"
    )
    assert "82%" in humidity
    assert "very humid" in humidity

    general = llm.compose_weather_reply(
        "London",
        sample_weather(),
        sample_forecast(),
        sample_hourly(),
        request_type="current_weather",
    )
    lowered = general.lower()
    assert "4°c" in lowered
    assert "light rain" in lowered
    assert "umbrella" in lowered


def test_empty_data_is_handled_gracefully():
    reply = llm.compose_weather_reply(
        "London", {}, [], [], request_type="rain", time_period="today"
    )
    assert "couldn't get weather data" in reply.lower()


def test_plain_condition_wording_is_used_in_replies():
    reply = llm.compose_weather_reply(
        "London",
        {"temperature": 4.0, "condition": "Slight rain"},
        [],
        request_type="current_weather",
    )
    assert "light rain" in reply.lower()


async def test_generate_weather_response_without_keys_uses_deterministic(monkeypatch):
    monkeypatch.setattr(config, "usable_api_key", lambda name: None)
    reply = await llm.generate_weather_response(
        "Will it rain in London today?",
        sample_weather(),
        sample_forecast(),
        sample_hourly(),
        location_name="London",
        request_type="rain",
        time_period="today",
    )
    assert "rain is likely" in reply.lower()


async def test_generate_weather_response_uses_llm_when_available(monkeypatch):
    monkeypatch.setattr(
        config, "usable_api_key", lambda name: "key" if name == "GEMINI_API_KEY" else None
    )

    async def fake_gemini(prompt, **kwargs):
        assert "London" in prompt
        assert "°F" in prompt
        assert "India" not in prompt
        return "Take an umbrella — rain is likely this afternoon."

    monkeypatch.setattr(llm, "generate_gemini_response", fake_gemini)
    reply = await llm.generate_weather_response(
        "Will it rain in London today?",
        sample_weather(),
        sample_forecast(),
        sample_hourly(),
        location_name="London",
        unit="imperial",
        request_type="rain",
        time_period="today",
    )
    assert reply.startswith("Take an umbrella")


async def test_generate_weather_response_falls_back_when_llm_fails(monkeypatch):
    monkeypatch.setattr(
        config, "usable_api_key", lambda name: "key" if name == "GEMINI_API_KEY" else None
    )

    async def failing_gemini(prompt, **kwargs):
        raise RuntimeError("provider down")

    monkeypatch.setattr(llm, "generate_gemini_response", failing_gemini)
    reply = await llm.generate_weather_response(
        "Will it rain in London today?",
        sample_weather(),
        sample_forecast(),
        sample_hourly(),
        location_name="London",
        request_type="rain",
        time_period="today",
    )
    assert "rain is likely" in reply.lower()
