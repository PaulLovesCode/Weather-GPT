from starlette.requests import Request

import config
import ratelimit


def make_request(client_host: str = "10.0.0.1", headers: dict[str, str] | None = None) -> Request:
    raw_headers = [
        (name.lower().encode("latin-1"), value.encode("latin-1"))
        for name, value in (headers or {}).items()
    ]
    return Request(
        {
            "type": "http",
            "method": "GET",
            "path": "/",
            "headers": raw_headers,
            "client": (client_host, 12345),
            "scheme": "http",
            "server": ("testserver", 80),
        }
    )


def test_client_ip_uses_forwarded_header_when_trusted(monkeypatch):
    monkeypatch.setattr(config, "TRUST_PROXY_HEADERS", True)
    request = make_request(
        "10.0.0.5",
        {"X-Forwarded-For": "203.0.113.9, 10.0.0.5"},
    )
    assert ratelimit.client_ip_from_request(request) == "203.0.113.9"


def test_client_ip_ignores_forwarded_header_when_untrusted(monkeypatch):
    monkeypatch.setattr(config, "TRUST_PROXY_HEADERS", False)
    request = make_request(
        "10.0.0.5",
        {"X-Forwarded-For": "203.0.113.9"},
    )
    assert ratelimit.client_ip_from_request(request) == "10.0.0.5"


def test_client_ip_falls_back_to_real_ip_header(monkeypatch):
    monkeypatch.setattr(config, "TRUST_PROXY_HEADERS", True)
    request = make_request("10.0.0.5", {"X-Real-IP": "198.51.100.7"})
    assert ratelimit.client_ip_from_request(request) == "198.51.100.7"


async def test_sliding_window_blocks_and_reports_retry_after():
    limiter = ratelimit.SlidingWindowRateLimiter()
    allowed, retry_after = await limiter.check("test", "1.2.3.4", 2, 60.0)
    assert allowed is True
    assert retry_after == 0

    assert (await limiter.check("test", "1.2.3.4", 2, 60.0))[0] is True

    allowed, retry_after = await limiter.check("test", "1.2.3.4", 2, 60.0)
    assert allowed is False
    assert 0 < retry_after <= 60


async def test_limiter_separates_scopes_and_identifiers():
    limiter = ratelimit.SlidingWindowRateLimiter()
    assert (await limiter.check("a", "1.1.1.1", 1, 60.0))[0] is True
    assert (await limiter.check("a", "1.1.1.1", 1, 60.0))[0] is False
    assert (await limiter.check("b", "1.1.1.1", 1, 60.0))[0] is True
    assert (await limiter.check("a", "2.2.2.2", 1, 60.0))[0] is True


async def test_limiter_prunes_stale_entries():
    limiter = ratelimit.SlidingWindowRateLimiter()
    limiter._states[("old", "1.1.1.1")] = ratelimit._ScopeState(hits=[1.0])
    for i in range(300):
        await limiter.check("fresh", f"ip-{i % 3}", 5, 60.0)
    assert ("old", "1.1.1.1") not in limiter._states
