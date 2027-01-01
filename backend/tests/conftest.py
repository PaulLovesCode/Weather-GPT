import os
import sys
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

# Tests must never depend on real provider keys from backend/.env.
os.environ["GEMINI_API_KEY"] = ""
os.environ["OPENROUTER_API_KEY"] = ""


@pytest.fixture(autouse=True)
def reset_process_state():
    """Clear in-memory caches and rate limiter between tests."""
    import cache
    import ratelimit

    for getter in (
        cache.get_weather_cache,
        cache.get_forecast_cache,
        cache.get_hourly_cache,
        cache.get_geocoding_cache,
    ):
        cache_obj = getter()
        if hasattr(cache_obj, "clear"):
            cache_obj.clear()

    ratelimit.get_rate_limiter().reset()
    yield
