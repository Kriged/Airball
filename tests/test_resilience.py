import time

import pytest

from backend.app import app
from backend.core.cache import cache
from backend.core.provider_client import (
    ProviderCircuitOpenError,
    ProviderRateLimitedError,
    fetch_with_circuit_breaker,
)


class RateLimitedResponse:
    status_code = 429
    headers = {"Retry-After": "60"}

    def raise_for_status(self):
        raise AssertionError("A 429 must be handled before raise_for_status")


class CountingSession:
    def __init__(self):
        self.calls = 0

    def get(self, *_args, **_kwargs):
        self.calls += 1
        return RateLimitedResponse()


def test_rate_limit_is_fail_fast_and_opens_circuit():
    provider = "test-rate-limit"
    cache.clear_cooldown(provider)
    session = CountingSession()

    start = time.monotonic()
    with pytest.raises(ProviderRateLimitedError):
        fetch_with_circuit_breaker(provider, "https://example.test/scoreboard", request_session=session)
    assert time.monotonic() - start < 0.05

    with pytest.raises(ProviderCircuitOpenError):
        fetch_with_circuit_breaker(provider, "https://example.test/scoreboard", request_session=session)
    assert session.calls == 1
    cache.clear_cooldown(provider)


def test_edge_cache_headers_and_error_no_store():
    cache.set("nba:today_games", [], ttl=60, swr_ttl=300)
    cache.set("nba:standings", {}, ttl=60, swr_ttl=300)
    client = app.test_client()

    games = client.get("/api/nba/games/today")
    assert games.status_code == 200
    assert games.headers["Cache-Control"] == "public, max-age=15, s-maxage=45, stale-while-revalidate=300"

    standings = client.get("/api/nba/standings")
    assert standings.status_code == 200
    assert "s-maxage=1800" in standings.headers["Cache-Control"]
    assert "stale-while-revalidate=86400" in standings.headers["Cache-Control"]

    missing = client.get("/api/does-not-exist")
    assert missing.status_code == 404
    assert missing.headers["Cache-Control"] == "no-store"


def test_default_session_no_double_circuit_breaker(monkeypatch):
    from backend.core.provider_client import FailFastSession, session as default_session

    provider = "test-unified-cb"
    cache.clear_cooldown(provider)
    calls = {"count": 0}

    class RetryAfter45Response:
        status_code = 429
        headers = {"Retry-After": "45"}

        def raise_for_status(self):
            raise AssertionError("Should raise ProviderRateLimitedError first")

    def fake_raw_request(self, method, url, **kwargs):
        calls["count"] += 1
        return RetryAfter45Response()

    monkeypatch.setattr(FailFastSession, "raw_request", fake_raw_request)

    before = time.time()
    with pytest.raises(ProviderRateLimitedError):
        fetch_with_circuit_breaker(provider, "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard")

    assert calls["count"] == 1
    # Cooldown must reflect Retry-After (~45s), not be overwritten to 15s by a second breaker layer
    cooldown_remaining = cache.cooldown_until(provider) - before
    assert cooldown_remaining >= 40
    # Ensure no duplicate cooldown key was created under ESPN provider_key
    espn_key = default_session.provider_key("https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard")
    assert cache.cooldown_until(espn_key) <= before

    with pytest.raises(ProviderCircuitOpenError):
        fetch_with_circuit_breaker(provider, "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard")
    assert calls["count"] == 1
    cache.clear_cooldown(provider)


def test_cache_inflight_wait_timeout_prevents_indefinite_hang():
    import threading
    from backend.core.cache import Cache

    local_cache = Cache(persist_path=None, inflight_wait_timeout=0.05)
    # Simulate an abandoned inflight event that is never set
    stuck_event = threading.Event()
    local_cache.inflight["stuck-key"] = stuck_event

    start = time.monotonic()
    result = local_cache.get_with_swr("stuck-key", lambda: {"recovered": True}, ttl=60, swr_ttl=120)
    elapsed = time.monotonic() - start

    assert result == {"recovered": True}
    assert elapsed < 1.0
