"""Tests for fast CDN-backed team logo endpoints in backend/adapters/thesportsdb.py."""
import time
import pytest
import requests

from backend.app import app
from backend.core.cache import cache
from backend.adapters import thesportsdb


@pytest.fixture
def client(monkeypatch, tmp_path):
    def fail_external_http(*args, **kwargs):
        raise AssertionError(f"Unexpected external HTTP call: {args} {kwargs}")

    monkeypatch.setattr(thesportsdb._session, "get", fail_external_http)
    monkeypatch.setattr(requests, "get", fail_external_http)
    monkeypatch.setattr(requests.Session, "get", fail_external_http)
    monkeypatch.setattr(cache, "persist_path", tmp_path / "airball_cache.json")

    with cache.lock:
        saved_store = dict(cache.store)
        cache.store.clear()
        cache.store["nba:logos"] = {
            "value": {},
            "soft_expiry": time.time() + 86400,
            "hard_expiry": time.time() + 604800,
        }
        cache.store["nfl:logos"] = {
            "value": {},
            "soft_expiry": time.time() + 86400,
            "hard_expiry": time.time() + 604800,
        }

    app.config["TESTING"] = True
    try:
        with app.test_client() as test_client:
            yield test_client
    finally:
        with cache.lock:
            cache.store.clear()
            cache.store.update(saved_store)


def test_nfl_team_logos_fast_and_complete(client):
    start = time.perf_counter()
    resp = client.get("/api/nfl/teams/logos")
    elapsed_ms = (time.perf_counter() - start) * 1000

    assert resp.status_code == 200
    assert elapsed_ms < 50, f"/api/nfl/teams/logos took {elapsed_ms:.2f}ms"

    data = resp.get_json()
    assert isinstance(data, dict)
    for team in thesportsdb.NFL_TEAMS:
        assert team in data
    for required in ("KC", "WSH", "LAR", "LV", "WAS"):
        assert required in data
        assert "a.espncdn.com/combiner/i?img=/i/teamlogos/nfl/500/scoreboard/" in data[required]
        assert "&w=96&h=96" in data[required]

    assert "scoreboard/wsh.png" in data["WSH"]
    assert "scoreboard/wsh.png" in data["WAS"]


def test_nba_team_logos_fast_and_complete(client):
    start = time.perf_counter()
    resp = client.get("/api/nba/teams/logos")
    elapsed_ms = (time.perf_counter() - start) * 1000

    assert resp.status_code == 200
    assert elapsed_ms < 50, f"/api/nba/teams/logos took {elapsed_ms:.2f}ms"

    data = resp.get_json()
    assert isinstance(data, dict)
    assert len(data) == 30
    for team in thesportsdb.NBA_TEAMS:
        assert team in data
    for required in ("LAL", "NYK", "GSW", "NOP", "SAS", "UTA", "WAS"):
        assert required in data
        assert "a.espncdn.com/combiner/i?img=/i/teamlogos/nba/500/scoreboard/" in data[required]
        assert "&w=96&h=96" in data[required]

    assert "scoreboard/ny.png" in data["NYK"]
    assert "scoreboard/gs.png" in data["GSW"]
    assert "scoreboard/no.png" in data["NOP"]
    assert "scoreboard/sa.png" in data["SAS"]
    assert "scoreboard/utah.png" in data["UTA"]
    assert "scoreboard/wsh.png" in data["WAS"]


def test_empty_v2_cache_entry_is_not_trusted(client):
    with cache.lock:
        cache.store["nfl:logos_v2"] = {
            "value": {},
            "soft_expiry": time.time() + 86400,
            "hard_expiry": time.time() + 604800,
        }

    resp = client.get("/api/nfl/teams/logos")
    assert resp.status_code == 200
    data = resp.get_json()
    assert len(data) >= 32
    assert "KC" in data


def test_prewarm_tsdb_populates_v2_cache_without_http(client):
    from flask import Flask
    dummy_app = Flask(__name__)
    prewarm = thesportsdb.register_routes(dummy_app, cache)
    prewarm()

    nba_cached = cache.get("nba:logos_v2")
    nfl_cached = cache.get("nfl:logos_v2")
    assert isinstance(nba_cached, dict) and len(nba_cached) == 30
    assert isinstance(nfl_cached, dict) and len(nfl_cached) >= 32
    assert "LAL" in nba_cached
    assert "KC" in nfl_cached
    assert callable(thesportsdb._fetch_team_logo)
    assert callable(thesportsdb._fetch_player_photo)
    assert callable(thesportsdb._compute_logos)
    assert callable(thesportsdb.get_tsdb_base)
