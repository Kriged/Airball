"""
CIR Backend Integration & Automatic Test Discovery Suite.

Imports all pure-Python CIR golden/engine/adapter tests from
`backend/cir_engine/tests/test_cir_golden.py` so `pytest` running
`testpaths = tests` executes them automatically, and verifies Flask
endpoints, live-polling cache/delta semantics, boxscore enrichment, and
Cache-Control headers.
"""
from __future__ import annotations

import time
import pytest

from backend.adapters import espn_nba, espn_nfl, espn_ufc
from backend.app import app
from backend.cir_engine.models import NormalizedEvent
from backend.cir_engine.registry import cir_registry
from backend.cir_engine.tests.test_cir_golden import *  # noqa: F401, F403
from backend.core.cache import cache
from backend.core.provider_client import ProviderUnavailableError


@pytest.fixture
def client():
    app.config["TESTING"] = True
    with app.test_client() as c:
        yield c


@pytest.fixture(autouse=True)
def clean_cir_state():
    """Keep cir_registry isolated across tests."""
    with cir_registry._lock:
        existing_keys = set(cir_registry._engines.keys())
    yield
    with cir_registry._lock:
        for key in list(cir_registry._engines.keys()):
            if key not in existing_keys:
                cir_registry._engines.pop(key, None)


def _dummy_resp(payload: dict):
    class _Resp:
        def json(self):
            return payload

    return _Resp()


def _build_nba_summary(
    *,
    is_final: bool = False,
    period: int = 1,
    display_clock: str = "10:00",
    plays: list[dict] | None = None,
    home_min: str = "6",
    home_pts: str = "8",
) -> dict:
    status_type = (
        {"name": "STATUS_FINAL", "state": "post", "completed": True}
        if is_final
        else {"name": "STATUS_IN_PROGRESS", "state": "in", "completed": False}
    )
    return {
        "header": {
            "competitions": [
                {
                    "competitors": [
                        {"homeAway": "home", "team": {"id": "13", "abbreviation": "LAL"}},
                        {"homeAway": "away", "team": {"id": "2", "abbreviation": "BOS"}},
                    ],
                    "status": {
                        "period": period,
                        "displayClock": display_clock,
                        "type": status_type,
                    },
                }
            ]
        },
        "boxscore": {
            "players": [
                {
                    "team": {"id": "13", "abbreviation": "LAL"},
                    "statistics": [
                        {
                            "names": [
                                "MIN", "FG", "3PT", "FT", "REB", "AST", "STL",
                                "BLK", "TO", "PF", "+/-", "PTS",
                            ],
                            "athletes": [
                                {
                                    "athlete": {
                                        "id": "1001",
                                        "displayName": "Laker Guard",
                                        "jersey": "77",
                                        "position": {"abbreviation": "PG"},
                                    },
                                    "starter": True,
                                    "stats": [
                                        home_min, "3-6", "2-4", "0-0", "2", "4",
                                        "1", "0", "1", "1", "+6", home_pts,
                                    ],
                                },
                                {
                                    "athlete": {
                                        "id": "1002",
                                        "displayName": "Laker Bench",
                                        "jersey": "12",
                                        "position": {"abbreviation": "SF"},
                                    },
                                    "starter": False,
                                    "stats": [
                                        "0", "0-0", "0-0", "0-0", "0", "0",
                                        "0", "0", "0", "0", "0", "0",
                                    ],
                                },
                            ],
                        }
                    ],
                },
                {
                    "team": {"id": "2", "abbreviation": "BOS"},
                    "statistics": [
                        {
                            "names": [
                                "MIN", "FG", "3PT", "FT", "REB", "AST", "STL",
                                "BLK", "TO", "PF", "+/-", "PTS",
                            ],
                            "athletes": [
                                {
                                    "athlete": {
                                        "id": "2001",
                                        "displayName": "Celtic Forward",
                                        "jersey": "0",
                                        "position": {"abbreviation": "SF"},
                                    },
                                    "starter": True,
                                    "stats": [
                                        home_min, "2-5", "0-2", "1-1", "3", "1",
                                        "0", "1", "2", "2", "-6", "5",
                                    ],
                                }
                            ],
                        }
                    ],
                },
            ]
        },
        "plays": plays or [],
    }


def _expire_soft_ttl(key: str) -> None:
    with cache.lock:
        entry = cache.store.get(key)
        if isinstance(entry, dict):
            entry["soft_expiry"] = time.time() - 1.0


def _expire_hard_ttl(key: str) -> None:
    with cache.lock:
        entry = cache.store.get(key)
        if isinstance(entry, dict):
            now = time.time()
            entry["soft_expiry"] = now - 2.0
            entry["hard_expiry"] = now - 1.0


def test_matches_ratings_nba_cold_start_and_live_15s_refresh_with_deltas(client, monkeypatch) -> None:
    """Verify NBA cold-start hydration, 15s cache hit, and refresh delta tracking across two summaries."""
    game_id = "401999101"
    summary_1 = _build_nba_summary(
        period=1,
        display_clock="10:00",
        home_min="2",
        home_pts="0",
        plays=[
            {
                "id": "pl_1",
                "period": {"number": 1},
                "clock": {"displayValue": "10:00"},
                "team": {"id": "13"},
                "type": {"text": "Defensive Rebound"},
                "text": "Laker Guard defensive rebound",
                "homeScore": 0,
                "awayScore": 0,
                "participants": [{"athlete": {"id": "1001"}}],
            }
        ],
    )
    summary_2 = _build_nba_summary(
        period=1,
        display_clock="06:00",
        home_min="6",
        home_pts="6",
        plays=[
            {
                "id": "pl_1",
                "period": {"number": 1},
                "clock": {"displayValue": "10:00"},
                "team": {"id": "13"},
                "type": {"text": "Defensive Rebound"},
                "text": "Laker Guard defensive rebound",
                "homeScore": 0,
                "awayScore": 0,
                "participants": [{"athlete": {"id": "1001"}}],
            },
            {
                "id": "pl_2",
                "period": {"number": 1},
                "clock": {"displayValue": "08:00"},
                "team": {"id": "13"},
                "type": {"text": "Jump Shot"},
                "text": "Laker Guard makes 26-foot three point jumper",
                "scoringPlay": True,
                "shootingPlay": True,
                "pointsAttempted": 3,
                "homeScore": 3,
                "awayScore": 0,
                "participants": [{"athlete": {"id": "1001"}}],
            },
            {
                "id": "pl_3",
                "period": {"number": 1},
                "clock": {"displayValue": "06:30"},
                "team": {"id": "13"},
                "type": {"text": "Jump Shot"},
                "text": "Laker Guard makes 25-foot three point jumper",
                "scoringPlay": True,
                "shootingPlay": True,
                "pointsAttempted": 3,
                "homeScore": 6,
                "awayScore": 0,
                "participants": [{"athlete": {"id": "1001"}}],
            },
        ],
    )

    summaries = [summary_1, summary_2]
    fetch_calls = []

    def fake_get(url, **kwargs):
        fetch_calls.append(url)
        return _dummy_resp(summaries[min(len(fetch_calls) - 1, len(summaries) - 1)])

    monkeypatch.setattr(espn_nba.session, "get", fake_get)

    # 1. Cold-start hydration
    res1 = client.get(f"/api/matches/{game_id}/ratings")
    assert res1.status_code == 200
    snap1 = res1.get_json()
    assert snap1["type"] == "RATING_SNAPSHOT"
    assert snap1["match_id"] == game_id
    assert snap1["sport"] == "basketball"
    assert len(fetch_calls) == 1
    r1_guard = snap1["players"]["1001"]["rating"]
    assert snap1["players"]["1002"]["has_participated"] is False
    assert snap1["players"]["1002"]["rating"] == 6.0

    # 2. Within 15s TTL -> returns cached live snapshot without calling ESPN again
    res_cached = client.get(f"/api/matches/{game_id}/ratings")
    assert res_cached.status_code == 200
    assert len(fetch_calls) == 1

    # 3. Expire 15s live soft TTL (keeping SWR hard TTL so prev_snapshot is preserved)
    #    and expire summary cache so ESPN summary_2 is fetched synchronously -> computes delta vs snap1
    _expire_soft_ttl(f"nba:cir_live_v1_{game_id}")
    _expire_hard_ttl(f"nba:summary_{game_id}")

    res2 = client.get(f"/api/matches/{game_id}/ratings")
    assert res2.status_code == 200
    assert len(fetch_calls) == 2
    snap2 = res2.get_json()
    r2_guard = snap2["players"]["1001"]["rating"]
    assert r2_guard > r1_guard
    assert snap2["players"]["1001"]["delta"] == round(r2_guard - r1_guard, 1)


def test_matches_ratings_final_game_cache_and_eviction(client, monkeypatch) -> None:
    """Verify final NBA game caches under cir_final_v1 and evicts match from cir_registry."""
    game_id = "401999102"
    final_summary = _build_nba_summary(
        is_final=True,
        period=4,
        display_clock="0:00",
        home_min="36",
        home_pts="22",
        plays=[
            {
                "id": "fin_1",
                "period": {"number": 4},
                "clock": {"displayValue": "0:30"},
                "team": {"id": "13"},
                "type": {"text": "Jump Shot"},
                "text": "Laker Guard makes three point jumper",
                "scoringPlay": True,
                "shootingPlay": True,
                "pointsAttempted": 3,
                "homeScore": 100,
                "awayScore": 95,
                "participants": [{"athlete": {"id": "1001"}}],
            }
        ],
    )
    fetch_count = 0

    def fake_get(url, **kwargs):
        nonlocal fetch_count
        fetch_count += 1
        return _dummy_resp(final_summary)

    monkeypatch.setattr(espn_nba.session, "get", fake_get)

    res1 = client.get(f"/api/matches/{game_id}/ratings")
    assert res1.status_code == 200
    assert fetch_count == 1
    assert cir_registry.has_match(game_id) is False
    assert cache.get(f"nba:cir_final_v1_{game_id}") is not None

    # Subsequent call hits final cache without calling ESPN
    res2 = client.get(f"/api/matches/{game_id}/ratings")
    assert res2.status_code == 200
    assert fetch_count == 1
    assert res2.get_json() == res1.get_json()


def test_matches_ratings_manual_football_and_error_codes(client) -> None:
    """Verify manual football match in cir_registry, 400 invalid ID, and 404 unknown match."""
    match_id = "fb-manual-2026"
    cir_registry.init_match(
        match_id=match_id,
        sport="football",
        home_lineup=[
            {"player_id": "fb_9", "team_id": "ars", "role": "FWD", "is_starter": True, "name": "Striker"}
        ],
        away_lineup=[
            {"player_id": "fb_1", "team_id": "che", "role": "GK", "is_starter": True, "name": "Keeper"}
        ],
    )
    cir_registry.ingest(
        NormalizedEvent(
            event_id="fb_g1",
            match_id=match_id,
            sport="football",
            clock_minute=22.0,
            event_type="goal",
            team_id="ars",
            primary_player_id="fb_9",
            score_home=1,
            score_away=0,
            is_home_team=True,
            xg=0.25,
        )
    )

    res_fb = client.get(f"/api/matches/{match_id}/ratings?sport=football")
    assert res_fb.status_code == 200
    data = res_fb.get_json()
    assert data["sport"] == "football"
    assert data["players"]["fb_9"]["rating"] > 6.0

    # Also resolves automatically via _is_manual_cir_engine when ?sport= is omitted
    res_default = client.get(f"/api/matches/{match_id}/ratings")
    assert res_default.status_code == 200
    assert res_default.get_json()["sport"] == "football"

    # 400 invalid match ID
    res_400 = client.get("/api/matches/bad!id/ratings")
    assert res_400.status_code == 400

    # 404 unknown non-NBA match
    res_404 = client.get("/api/matches/unknown-fb-match-404/ratings?sport=football")
    assert res_404.status_code == 404


def test_nba_boxscore_includes_cir_fields_and_preserves_legacy_fields(client, monkeypatch) -> None:
    """Verify GET /api/nba/games/<id>/boxscore attaches CIR fields while keeping legacy schema."""
    game_id = "401999103"
    summary = _build_nba_summary(
        period=2,
        display_clock="05:00",
        home_min="16",
        home_pts="11",
        plays=[
            {
                "id": "bx_1",
                "period": {"number": 1},
                "clock": {"displayValue": "09:00"},
                "team": {"id": "13"},
                "type": {"text": "Jump Shot"},
                "text": "Laker Guard makes three point jumper",
                "scoringPlay": True,
                "shootingPlay": True,
                "pointsAttempted": 3,
                "homeScore": 3,
                "awayScore": 0,
                "participants": [{"athlete": {"id": "1001"}}],
            }
        ],
    )
    monkeypatch.setattr(espn_nba.session, "get", lambda url, **kw: _dummy_resp(summary))

    res = client.get(f"/api/nba/games/{game_id}/boxscore")
    assert res.status_code == 200
    data = res.get_json()
    assert "home" in data and "away" in data
    assert len(data["home"]) >= 1

    guard = next(p for p in data["home"] if p["id"] == "1001")
    # Legacy boxscore fields preserved
    for legacy_key in (
        "id", "name", "starter", "num", "pos", "min", "pts", "reb", "ast",
        "stl", "blk", "to", "pf", "pm", "fgm", "fga", "threePm", "threePa", "ftm", "fta",
    ):
        assert legacy_key in guard, f"Missing legacy field {legacy_key}"
    assert guard["starter"] is True
    assert guard["pts"] == 11
    assert guard["fgm"] == 3 and guard["fga"] == 6
    assert guard["threePm"] == 2 and guard["threePa"] == 4

    # CIR enrichment fields present
    for cir_key in (
        "rating", "ratingDelta", "zScore", "isProvisional", "hasParticipated", "breakdown",
    ):
        assert cir_key in guard, f"Missing CIR field {cir_key}"
    assert guard["hasParticipated"] is True
    assert guard["rating"] > 6.0
    assert isinstance(guard["breakdown"]["positive"], list)
    assert isinstance(guard["breakdown"]["negative"], list)


def test_nba_games_ratings_endpoint_and_edge_cache_headers(client, monkeypatch) -> None:
    """Verify GET /api/nba/games/<id>/ratings returns 200 JSON with s-maxage=15, stale-while-revalidate=120."""
    game_id = "401999104"
    summary = _build_nba_summary(period=1, display_clock="08:00", home_min="4", home_pts="3")
    monkeypatch.setattr(espn_nba.session, "get", lambda url, **kw: _dummy_resp(summary))

    res = client.get(f"/api/nba/games/{game_id}/ratings")
    assert res.status_code == 200
    payload = res.get_json()
    assert payload["type"] == "RATING_SNAPSHOT"
    assert payload["match_id"] == game_id
    cache_control = res.headers.get("Cache-Control", "")
    assert "s-maxage=15" in cache_control
    assert "stale-while-revalidate=120" in cache_control

    # Invalid game ID -> 400 with no-store
    bad_res = client.get("/api/nba/games/bad!id/ratings")
    assert bad_res.status_code == 400
    assert bad_res.headers.get("Cache-Control") == "no-store"

    # Provider failure -> 503
    def fail_get(url, **kw):
        raise ProviderUnavailableError("ESPN down")

    monkeypatch.setattr(espn_nba.session, "get", fail_get)
    err_res = client.get("/api/nba/games/401999999/ratings")
    assert err_res.status_code == 503


def _build_nfl_summary(*, is_final: bool = False, period: int = 1, clock: str = "10:00", pass_yds: str = "120", pass_td: str = "1") -> dict:
    status_type = (
        {"name": "STATUS_FINAL", "state": "post", "completed": True}
        if is_final
        else {"name": "STATUS_IN_PROGRESS", "state": "in", "completed": False}
    )
    return {
        "header": {
            "competitions": [
                {
                    "date": "2026-10-04T20:25Z",
                    "status": {"period": period, "displayClock": clock, "type": status_type},
                    "competitors": [
                        {"homeAway": "home", "score": "14", "team": {"id": "12", "abbreviation": "KC", "displayName": "Kansas City Chiefs"}},
                        {"homeAway": "away", "score": "7", "team": {"id": "2", "abbreviation": "BUF", "displayName": "Buffalo Bills"}},
                    ],
                }
            ]
        },
        "boxscore": {
            "teams": [
                {"team": {"id": "12", "abbreviation": "KC"}, "homeAway": "home", "statistics": [{"name": "totalYards", "displayValue": "220"}]},
                {"team": {"id": "2", "abbreviation": "BUF"}, "homeAway": "away", "statistics": [{"name": "totalYards", "displayValue": "150"}]},
            ],
            "players": [
                {
                    "team": {"id": "12", "abbreviation": "KC"},
                    "statistics": [
                        {
                            "name": "passing",
                            "keys": ["completions/passingAttempts", "passingYards", "passingTouchdowns", "interceptions", "adjQBR", "sacks-sackYardsLost"],
                            "athletes": [
                                {"athlete": {"id": "3139477", "displayName": "Patrick Mahomes", "jersey": "15", "position": {"abbreviation": "QB"}}, "stats": [f"10/14", pass_yds, pass_td, "0", "88.4", "1-7"]},
                            ],
                        },
                        {
                            "name": "rushing",
                            "keys": ["rushingAttempts", "rushingYards", "rushingTouchdowns"],
                            "athletes": [
                                {"athlete": {"id": "4361529", "displayName": "Isiah Pacheco", "jersey": "10", "position": {"abbreviation": "RB"}}, "stats": ["10", "55", "1"]},
                            ],
                        },
                        {
                            "name": "receiving",
                            "keys": ["receptions", "receivingYards", "receivingTouchdowns"],
                            "athletes": [
                                {"athlete": {"id": "15847", "displayName": "Travis Kelce", "jersey": "87", "position": {"abbreviation": "TE"}}, "stats": ["5", "65", "1"]},
                            ],
                        },
                        {
                            "name": "defensive",
                            "keys": ["totalTackles", "soloTackles", "sacks", "tacklesForLoss", "interceptions"],
                            "athletes": [
                                {"athlete": {"id": "3044859", "displayName": "Chris Jones", "jersey": "95", "position": {"abbreviation": "DT"}}, "stats": ["4", "3", "1", "1", "0"]},
                            ],
                        },
                    ],
                },
                {
                    "team": {"id": "2", "abbreviation": "BUF"},
                    "statistics": [
                        {
                            "name": "passing",
                            "keys": ["completions/passingAttempts", "passingYards", "passingTouchdowns", "interceptions", "adjQBR"],
                            "athletes": [
                                {"athlete": {"id": "3918298", "displayName": "Josh Allen", "jersey": "17", "position": {"abbreviation": "QB"}}, "stats": ["9/16", "110", "1", "1", "65.2"]},
                            ],
                        }
                    ],
                },
            ],
        },
        "drives": {
            "previous": [
                {
                    "id": "d1",
                    "team": {"id": "12", "abbreviation": "KC"},
                    "plays": [
                        {
                            "id": "nfl_p1",
                            "period": {"number": 1},
                            "clock": {"displayValue": "11:00"},
                            "type": {"text": "Passing Touchdown"},
                            "text": "P.Mahomes pass deep to T.Kelce for 25 yards, TOUCHDOWN.",
                            "scoringPlay": True,
                            "homeScore": 7,
                            "awayScore": 0,
                            "start": {"team": {"id": "12"}, "down": 2, "distance": 6},
                            "statYardage": 25,
                            "participants": [{"athlete": {"id": "3139477"}}, {"athlete": {"id": "15847"}}],
                        }
                    ],
                }
            ]
        },
    }


def test_nfl_cir_snapshot_live_delta_final_eviction_and_routes(client, monkeypatch) -> None:
    """Verify NFL CIR live cache, delta refresh, final eviction, and route validation/errors."""
    game_id = "401888101"
    for key in (f"nfl:cir_live_v1_{game_id}", f"nfl:cir_final_v1_{game_id}", f"nfl:summary_{game_id}"):
        cache.store.pop(key, None)

    sum1 = _build_nfl_summary(is_final=False, period=1, clock="08:00", pass_yds="120", pass_td="1")
    sum2 = _build_nfl_summary(is_final=False, period=2, clock="04:00", pass_yds="260", pass_td="3")
    sum2["drives"]["previous"].append(
        {
            "id": "d2",
            "team": {"id": "12", "abbreviation": "KC"},
            "plays": [
                {
                    "id": "nfl_p2",
                    "period": {"number": 2},
                    "clock": {"displayValue": "04:30"},
                    "type": {"text": "Passing Touchdown"},
                    "text": "P.Mahomes pass deep to T.Kelce for 35 yards, TOUCHDOWN.",
                    "scoringPlay": True,
                    "homeScore": 14,
                    "awayScore": 0,
                    "start": {"team": {"id": "12"}, "down": 1, "distance": 10},
                    "statYardage": 35,
                    "participants": [{"athlete": {"id": "3139477"}}, {"athlete": {"id": "15847"}}],
                }
            ],
        }
    )
    summaries = [sum1, sum2]
    calls = []

    def fake_get(url, **kw):
        calls.append(url)
        return _dummy_resp(summaries[min(len(calls) - 1, len(summaries) - 1)])

    monkeypatch.setattr(espn_nfl.session, "get", fake_get)

    res1 = client.get(f"/api/nfl/games/{game_id}/ratings")
    assert res1.status_code == 200
    snap1 = res1.get_json()
    assert snap1["sport"] == "nfl"
    assert snap1["match_id"] == game_id
    assert len(calls) == 1
    assert "s-maxage=15" in res1.headers.get("Cache-Control", "")

    # Cached 15s hit via /api/matches/<id>/ratings?sport=nfl and american_football
    res_cached = client.get(f"/api/matches/{game_id}/ratings?sport=nfl")
    assert res_cached.status_code == 200
    assert len(calls) == 1
    res_alias = client.get(f"/api/matches/{game_id}/ratings?sport=american_football")
    assert res_alias.status_code == 200
    assert len(calls) == 1

    # Expire live soft TTL and summary cache to compute refresh delta
    _expire_soft_ttl(f"nfl:cir_live_v1_{game_id}")
    _expire_hard_ttl(f"nfl:summary_{game_id}")
    res2 = client.get(f"/api/nfl/games/{game_id}/ratings")
    assert res2.status_code == 200
    assert len(calls) == 2
    snap2 = res2.get_json()
    r1 = snap1["players"]["3139477"]["rating"]
    r2 = snap2["players"]["3139477"]["rating"]
    assert snap2["players"]["3139477"]["delta"] == round(r2 - r1, 1)

    # Final game caches under nfl:cir_final_v1_ and evicts registry
    final_id = "401888102"
    for key in (f"nfl:cir_live_v1_{final_id}", f"nfl:cir_final_v1_{final_id}", f"nfl:summary_{final_id}"):
        cache.store.pop(key, None)
    final_sum = _build_nfl_summary(is_final=True, period=4, clock="00:00")
    monkeypatch.setattr(espn_nfl.session, "get", lambda *a, **kw: _dummy_resp(final_sum))
    res_fin = client.get(f"/api/nfl/games/{final_id}/ratings")
    assert res_fin.status_code == 200
    assert cir_registry.has_match(final_id) is False
    assert cache.get(f"nfl:cir_final_v1_{final_id}") is not None

    # Invalid slug -> 400; ProviderUnavailableError -> 503
    assert client.get("/api/nfl/games/bad!id/ratings").status_code == 400
    monkeypatch.setattr(espn_nfl.session, "get", lambda *a, **kw: (_ for _ in ()).throw(ProviderUnavailableError("down")))
    assert client.get("/api/nfl/games/401888999/ratings").status_code == 503


def test_nfl_single_game_enriches_cir_rating_without_overwriting_qbr(client, monkeypatch) -> None:
    """Verify /api/nfl/games/<id> enriches boxScore & topPerformers with cirRating while preserving qbr and not setting rating."""
    game_id = "401888103"
    for key in (f"nfl:game_detail_v2_{game_id}", f"nfl:cir_live_v1_{game_id}", f"nfl:cir_final_v1_{game_id}"):
        cache.store.pop(key, None)
    summary = _build_nfl_summary(is_final=True, period=4, clock="00:00")
    monkeypatch.setattr(espn_nfl.session, "get", lambda *a, **kw: _dummy_resp(summary))

    res = client.get(f"/api/nfl/games/{game_id}")
    assert res.status_code == 200
    data = res.get_json()

    kc_pass = data["boxScore"]["home"]["passing"][0]
    assert kc_pass["qbr"] == "88.4"
    assert "rating" not in kc_pass
    for field in ("cirRating", "ratingDelta", "zScore", "isProvisional", "hasParticipated", "minutesPlayed", "breakdown"):
        assert field in kc_pass, f"Missing {field} on passing row"

    kc_rush = data["boxScore"]["home"]["rushing"][0]
    assert "cirRating" in kc_rush
    kc_def = data["boxScore"]["home"]["defensive"][0]
    assert "cirRating" in kc_def

    tp_mahomes = next(tp for tp in data["topPerformers"] if tp["id"] == "3139477")
    assert "rating" not in tp_mahomes
    assert tp_mahomes["cirRating"] == kc_pass["cirRating"]


def test_ufc_cir_snapshot_routes_manual_preservation_and_final_eviction(client) -> None:
    """Verify UFC bout CIR ratings route, /api/matches/<id>/ratings?sport=ufc|mma, final eviction, and manual preservation."""
    bout_id = "ufc-live-bout-1"
    for key in (f"ufc:cir_live_v1_{bout_id}", f"ufc:cir_final_v1_{bout_id}", "ufc:events"):
        cache.store.pop(key, None)

    live_event = {
        "id": "ufc-ev-1",
        "status": "LIVE",
        "bouts": [
            {
                "id": bout_id,
                "rounds": 3,
                "round": 1,
                "time": "4:00",
                "fighter1": {"id": "red-1", "name": "Red Fighter", "winner": False, "stats": {"sigStrikes": 15, "knockdowns": 1}},
                "fighter2": {"id": "blue-1", "name": "Blue Fighter", "winner": False, "stats": {"sigStrikes": 5}},
            }
        ],
    }
    cache.set("ufc:events", [live_event], ttl=60, swr_ttl=300)

    res1 = client.get(f"/api/ufc/bouts/{bout_id}/ratings")
    assert res1.status_code == 200
    snap1 = res1.get_json()
    assert snap1["sport"] == "ufc"
    assert snap1["players"]["red-1"]["rating"] > snap1["players"]["blue-1"]["rating"]
    assert "s-maxage=15" in res1.headers.get("Cache-Control", "")

    # Matches alias with sport=ufc and sport=mma
    assert client.get(f"/api/matches/{bout_id}/ratings?sport=ufc").status_code == 200
    assert client.get(f"/api/matches/{bout_id}/ratings?sport=mma").status_code == 200

    # Completed bout caches under ufc:cir_final_v1_ and evicts from cir_registry
    fin_bout_id = "ufc-fin-bout-2"
    for key in (f"ufc:cir_live_v1_{fin_bout_id}", f"ufc:cir_final_v1_{fin_bout_id}"):
        cache.store.pop(key, None)
    fin_event = {
        "id": "ufc-ev-2",
        "status": "COMPLETED",
        "bouts": [
            {
                "id": fin_bout_id,
                "rounds": 3,
                "round": 2,
                "time": "2:10",
                "method": "KO/TKO",
                "fighter1": {"id": "red-2", "name": "Winner", "winner": True, "stats": {"sigStrikes": 32, "knockdowns": 1}},
                "fighter2": {"id": "blue-2", "name": "Loser", "winner": False, "stats": {"sigStrikes": 12}},
            }
        ],
    }
    cache.set("ufc:events", [live_event, fin_event], ttl=60, swr_ttl=300)
    res_fin = client.get(f"/api/ufc/bouts/{fin_bout_id}/ratings")
    assert res_fin.status_code == 200
    assert cir_registry.has_match(fin_bout_id) is False
    assert cache.get(f"ufc:cir_final_v1_{fin_bout_id}") is not None

    # Manual UFC engine preservation
    manual_bout_id = "ufc-manual-bout-9"
    cir_registry.init_match(
        match_id=manual_bout_id,
        sport="ufc",
        home_lineup=[{"player_id": "m_red", "team_id": "m_red", "role": "STRIKER", "starter": True, "name": "Manual Red"}],
        away_lineup=[{"player_id": "m_blue", "team_id": "m_blue", "role": "GRAPPLER", "starter": True, "name": "Manual Blue"}],
    )
    cir_registry.ingest(
        NormalizedEvent(
            event_id="m_kd_1",
            match_id=manual_bout_id,
            sport="ufc",
            clock_minute=2.5,
            event_type="knockdown_heavy",
            team_id="m_red",
            primary_player_id="m_red",
            secondary_player_id="m_blue",
            is_home_team=True,
        )
    )
    res_manual = client.get(f"/api/matches/{manual_bout_id}/ratings?sport=ufc")
    assert res_manual.status_code == 200
    assert res_manual.get_json()["players"]["m_red"]["rating"] > 6.0

    # Validation & 404
    assert client.get("/api/ufc/bouts/bad!id/ratings").status_code == 400
    assert client.get("/api/ufc/bouts/nonexistent-bout-404/ratings").status_code == 404
    cache.store.pop("ufc:events", None)
