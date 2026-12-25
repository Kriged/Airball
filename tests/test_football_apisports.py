"""
Unit tests for API-Sports Football v3 adapter (strict Top 5 + UEFA, SWR caching).
All HTTP calls are mocked — never hits the real network or spends daily quota.
"""
from unittest.mock import patch

import pytest

from backend.adapters import apisports_football
from backend.app import app
from backend.core.cache import Cache


SAMPLE_EPL_FINAL_FIXTURE = {
    "fixture": {
        "id": 1208398,
        "referee": "T. Bramall",
        "date": "2025-05-25T15:00:00+00:00",
        "venue": {"name": "Old Trafford", "city": "Manchester"},
        "status": {"long": "Match Finished", "short": "FT", "elapsed": 90, "extra": None},
    },
    "league": {
        "id": 39,
        "name": "Premier League",
        "country": "England",
        "logo": "https://media.api-sports.io/football/leagues/39.png",
        "season": 2024,
        "round": "Regular Season - 38",
    },
    "teams": {
        "home": {"id": 33, "name": "Manchester United", "logo": "https://media.api-sports.io/football/teams/33.png"},
        "away": {"id": 66, "name": "Aston Villa", "logo": "https://media.api-sports.io/football/teams/66.png"},
    },
    "goals": {"home": 2, "away": 0},
    "score": {"halftime": {"home": 0, "away": 0}, "fulltime": {"home": 2, "away": 0}},
    "events": [
        {
            "time": {"elapsed": 76, "extra": None},
            "team": {"id": 33, "name": "Manchester United"},
            "player": {"id": 111, "name": "A. Diallo"},
            "assist": {"id": 222, "name": "B. Fernandes"},
            "type": "Goal",
            "detail": "Normal Goal",
        },
        {
            "time": {"elapsed": 87, "extra": None},
            "team": {"id": 33, "name": "Manchester United"},
            "player": {"id": 333, "name": "C. Eriksen"},
            "assist": {"id": None, "name": None},
            "type": "Goal",
            "detail": "Penalty",
        },
    ],
}

SAMPLE_NON_TOP5_FIXTURE = {
    "fixture": {
        "id": 9999999,
        "date": "2026-12-23T14:00:00+00:00",
        "venue": {"name": "Some Stadium", "city": "Somewhere"},
        "status": {"long": "First Half", "short": "1H", "elapsed": 20, "extra": None},
    },
    "league": {"id": 206, "name": "Turkiye Kupasi", "country": "Turkey", "season": 2026, "round": "5th Round"},
    "teams": {
        "home": {"id": 3589, "name": "Fatih Karagumruk", "logo": ""},
        "away": {"id": 1007, "name": "Rizespor", "logo": ""},
    },
    "goals": {"home": 0, "away": 1},
    "score": {"halftime": {"home": 0, "away": 1}, "fulltime": {"home": None, "away": None}},
}

SAMPLE_STANDINGS_RESPONSE = {
    "errors": [],
    "response": [
        {
            "league": {
                "id": 39,
                "name": "Premier League",
                "logo": "https://media.api-sports.io/football/leagues/39.png",
                "season": 2024,
                "standings": [
                    [
                        {
                            "rank": 1,
                            "team": {"id": 40, "name": "Liverpool", "logo": "https://media.api-sports.io/football/teams/40.png"},
                            "points": 84,
                            "goalsDiff": 45,
                            "form": "LDWLW",
                            "description": "Promotion - Champions League (Group Stage)",
                            "all": {"played": 38, "win": 25, "draw": 9, "lose": 4, "goals": {"for": 86, "against": 41}},
                        },
                        {
                            "rank": 2,
                            "team": {"id": 42, "name": "Arsenal", "logo": "https://media.api-sports.io/football/teams/42.png"},
                            "points": 74,
                            "goalsDiff": 35,
                            "form": "WWLDW",
                            "description": "Promotion - Champions League (Group Stage)",
                            "all": {"played": 38, "win": 20, "draw": 14, "lose": 4, "goals": {"for": 69, "against": 34}},
                        },
                    ]
                ],
            }
        }
    ],
}


@pytest.fixture
def client():
    app.config["TESTING"] = True
    with app.test_client() as test_client:
        yield test_client


def test_format_fixture_final_and_events():
    game = apisports_football.format_fixture(SAMPLE_EPL_FINAL_FIXTURE)
    assert game["id"] == "apifb-1208398"
    assert game["league"] == "epl"
    assert game["season"] == "2024-25"
    assert game["status"] == "FINAL"
    assert game["homeScore"] == 2
    assert game["awayScore"] == 0
    assert len(game["events"]) == 2
    assert game["events"][0]["type"] == "goal"
    assert game["events"][0]["detail"] == "Assist: B. Fernandes"
    assert game["events"][0]["scoreHome"] == 1
    assert game["events"][1]["type"] == "penalty_goal"
    assert game["events"][1]["scoreHome"] == 2


def test_top5_date_filter_drops_other_leagues_and_caches_with_swr():
    local_cache = Cache()
    call_count = 0

    def fake_fetch(endpoint, params=None, **kwargs):
        nonlocal call_count
        call_count += 1
        assert endpoint == "fixtures"
        assert "live" not in (params or {})  # Never waste calls on live=all
        return {"errors": [], "response": [SAMPLE_EPL_FINAL_FIXTURE, SAMPLE_NON_TOP5_FIXTURE]}

    with patch.object(apisports_football, "fetch_football_api", side_effect=fake_fetch):
        first = apisports_football.get_top5_fixtures_for_date("2025-05-25", cache_obj=local_cache)
        second = apisports_football.get_top5_fixtures_for_date("2025-05-25", cache_obj=local_cache)

    assert call_count == 1  # Second read served from SWR cache
    assert len(first) == 1
    assert first[0]["id"] == "apifb-1208398"
    assert len(second) == 1


def test_final_fixture_detail_cached_immutably():
    local_cache = Cache()
    call_count = 0

    def fake_fetch(endpoint, params=None, **kwargs):
        nonlocal call_count
        call_count += 1
        if endpoint == "fixtures":
            return {"errors": [], "response": [SAMPLE_EPL_FINAL_FIXTURE]}
        return {"errors": [], "response": []}

    with patch.object(apisports_football, "fetch_football_api", side_effect=fake_fetch):
        first = apisports_football.get_fixture_detail("apifb-1208398", cache_obj=local_cache)
        second = apisports_football.get_fixture_detail("apifb-1208398", cache_obj=local_cache)

    # First call fetches fixture + lineups + statistics; second call hits football:final_game cache (0 API calls)
    assert call_count == 3
    assert first["id"] == "apifb-1208398"
    assert second["id"] == "apifb-1208398"
    assert local_cache.get("football:final_game:apifb-1208398") is not None


def test_football_home_shows_real_historical_games_when_no_games_today(client):
    from backend.adapters import espn_soccer
    from backend.core.cache import cache as app_cache

    historical = apisports_football.format_fixture(SAMPLE_EPL_FINAL_FIXTURE, include_events=False)
    app_cache.store.pop("football:espn:home:epl", None)
    app_cache.store.pop("football:espn:home:lkg:epl", None)
    try:
        # /api/football/home is now ESPN-primary to conserve API-Sports quota;
        # verify historical FINAL fixtures populate `current` and API-Sports is not called.
        with patch.object(espn_soccer, "is_live_api_enabled", return_value=True), \
             patch.object(espn_soccer, "get_league_scoreboard", return_value=[{**historical, "dataSource": "espn"}]), \
             patch.object(espn_soccer, "get_standings", return_value=None), \
             patch.object(apisports_football, "get_league_fixtures") as mock_apifb_fixtures:
            res = client.get("/api/football/home?league=epl")
    finally:
        app_cache.store.pop("football:espn:home:epl", None)
        app_cache.store.pop("football:espn:home:lkg:epl", None)

    assert res.status_code == 200
    data = res.get_json()
    assert data["league"]["slug"] == "epl"
    assert data["dataSource"] == "espn"
    assert len(data["current"]) == 1
    assert data["current"][0]["id"] == "apifb-1208398"
    assert data["current"][0]["status"] == "FINAL"
    assert data["upcoming"] == []
    mock_apifb_fixtures.assert_not_called()


def test_football_home_rejects_live_world_slug(client):
    res = client.get("/api/football/home?league=live")
    assert res.status_code == 404


def test_football_game_detail_and_ratings_for_apisports_id(client):
    detail = apisports_football.format_fixture(SAMPLE_EPL_FINAL_FIXTURE)
    detail["lineups"] = {
        "home": {
            "formation": "3-4-2-1",
            "starters": [{"id": "apip-111", "player_id": "apip-111", "name": "A. Diallo", "position": "FWD", "is_starter": True}],
            "bench": [],
        },
        "away": {
            "formation": "4-2-3-1",
            "starters": [{"id": "apip-444", "player_id": "apip-444", "name": "O. Watkins", "position": "FWD", "is_starter": True}],
            "bench": [],
        },
    }
    detail["stats"] = {"possession": {"home": 54, "away": 46}, "shots": {"home": 14, "away": 9}}

    with patch.object(apisports_football, "get_fixture_detail", return_value=detail):
        res = client.get("/api/football/games/apifb-1208398")
        assert res.status_code == 200
        data = res.get_json()
        assert data["id"] == "apifb-1208398"
        assert data["stats"]["possession"] == {"home": 54, "away": 46}
        assert "cirSnapshot" in data
        assert "cirEvents" not in data

        rating_res = client.get("/api/matches/apifb-1208398/ratings?sport=football")
        assert rating_res.status_code == 200
        snap = rating_res.get_json()
        assert snap["match_id"] == "apifb-1208398"
        assert "apip-111" in snap["players"]


def test_standings_free_plan_season_fallback_and_swr_cache():
    apisports_football._BLOCKED_SEASONS.clear()
    apisports_football._PREFERRED_SEASON = None
    local_cache = Cache()
    calls = []

    def fake_fetch(endpoint, params=None, **kwargs):
        calls.append(params)
        if params and params.get("season") == 2026:
            return {"errors": {"plan": "Free plans do not have access to this season, try from 2022 to 2024."}, "response": []}
        return SAMPLE_STANDINGS_RESPONSE

    with patch.object(apisports_football, "fetch_football_api", side_effect=fake_fetch):
        result1 = apisports_football.get_standings(
            "epl",
            cache_obj=local_cache,
            teams_by_slug={"arsenal": {"name": "Arsenal"}, "liverpool": {"name": "Liverpool"}},
        )
        result2 = apisports_football.get_standings(
            "epl",
            cache_obj=local_cache,
            teams_by_slug={"arsenal": {"name": "Arsenal"}, "liverpool": {"name": "Liverpool"}},
        )

    assert len(calls) == 2  # 2026 blocked -> 2024 fetched -> cached! Second call made 0 API calls
    assert result1["season"] == "2024-25"
    assert result2["season"] == "2024-25"
    assert result1["standings"][0]["team"] == "Liverpool"
    assert result1["standings"][0]["teamSlug"] == "liverpool"
    assert result1["standings"][1]["teamSlug"] == "arsenal"
    assert result1["standings"][0]["pts"] == 84

    apisports_football._BLOCKED_SEASONS.clear()
    apisports_football._PREFERRED_SEASON = None


def test_apisports_status_route_uses_swr(client):
    with patch.object(apisports_football, "get_status", return_value={"status": "active", "provider": "API-Sports Football v3"}):
        r = client.get("/api/football/apisports/status")
        assert r.status_code == 200
        assert r.get_json()["provider"] == "API-Sports Football v3"

    # /api/football/apisports/live was intentionally removed to conserve quota
    assert client.get("/api/football/apisports/live").status_code == 404
