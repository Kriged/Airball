"""
Unit tests for ESPN Soccer adapter (2026-27 live season, Top 5 + UEFA, SWR caching).
All HTTP calls are mocked — deterministic and fast.
"""
from unittest.mock import MagicMock, patch

import pytest

from backend.adapters import espn_soccer
from backend.app import app
from backend.core.cache import Cache


SAMPLE_SCOREBOARD = {
    "leagues": [
        {"calendar": ["2026-12-19T00:00Z", "2026-12-21T00:00Z", "2026-12-26T00:00Z"]}
    ],
    "events": [
        {
            "id": "401879202",
            "date": "2026-12-21T20:00Z",
            "season": {"slug": "2026-27"},
            "status": {"displayClock": "90'", "type": {"state": "post", "name": "STATUS_FULL_TIME", "shortDetail": "FT", "description": "Full Time"}},
            "competitions": [
                {
                    "date": "2026-12-21T20:00Z",
                    "venue": {"fullName": "Stamford Bridge"},
                    "competitors": [
                        {"homeAway": "home", "score": "0", "team": {"id": "363", "displayName": "Chelsea", "shortDisplayName": "Chelsea", "abbreviation": "CHE", "color": "034694", "logo": "https://a.espncdn.com/i/teamlogos/soccer/500/363.png"}},
                        {"homeAway": "away", "score": "2", "team": {"id": "362", "displayName": "Aston Villa", "shortDisplayName": "Aston Villa", "abbreviation": "AVL", "color": "670E36", "logo": "https://a.espncdn.com/i/teamlogos/soccer/500/362.png"}},
                    ],
                    "details": [
                        {
                            "scoringPlay": True,
                            "clock": {"displayValue": "9'"},
                            "team": {"id": "362"},
                            "athletesInvolved": [{"displayName": "Alysson"}],
                        }
                    ],
                }
            ],
        }
    ],
}

SAMPLE_SUMMARY = {
    "header": {
        "week": 17,
        "competitions": [
            {
                "date": "2026-12-21T20:00Z",
                "status": {"type": {"state": "post", "name": "STATUS_FULL_TIME", "shortDetail": "FT", "description": "Full Time"}},
                "competitors": [
                    {"homeAway": "home", "score": "0", "team": {"id": "363", "displayName": "Chelsea", "abbreviation": "CHE"}},
                    {"homeAway": "away", "score": "2", "team": {"id": "362", "displayName": "Aston Villa", "abbreviation": "AVL"}},
                ],
            }
        ],
    },
    "gameInfo": {"venue": {"fullName": "Stamford Bridge"}, "officials": [{"displayName": "M. Oliver"}]},
    "boxscore": {
        "teams": [
            {"team": {"id": "363"}, "statistics": [{"name": "possessionPct", "displayValue": "68.1"}, {"name": "totalShots", "displayValue": "19"}, {"name": "passPct", "displayValue": "0.9"}]},
            {"team": {"id": "362"}, "statistics": [{"name": "possessionPct", "displayValue": "31.9"}, {"name": "totalShots", "displayValue": "8"}, {"name": "passPct", "displayValue": "0.7"}]},
        ]
    },
    "rosters": [
        {
            "homeAway": "home",
            "formation": "4-2-3-1",
            "team": {"id": "363"},
            "roster": [
                {"starter": True, "jersey": "1", "athlete": {"id": "10", "displayName": "R. Sanchez"}, "position": {"abbreviation": "G"}},
            ],
        },
        {
            "homeAway": "away",
            "formation": "4-2-3-1",
            "team": {"id": "362"},
            "roster": [
                {"starter": True, "jersey": "11", "athlete": {"id": "382839", "displayName": "Alysson"}, "position": {"abbreviation": "F"}, "stats": [{"name": "totalGoals", "displayValue": "1"}]},
            ],
        },
    ],
    "keyEvents": [
        {
            "type": {"text": "Goal - Header", "type": "goal---header"},
            "shortText": "Alysson Goal - Header",
            "text": "Goal! Chelsea 0, Aston Villa 1.",
            "clock": {"value": 514.0, "displayValue": "9'"},
            "scoringPlay": True,
            "team": {"id": "362"},
            "participants": [{"athlete": {"id": "382839", "displayName": "Alysson"}}, {"athlete": {"id": "386992", "displayName": "J. Manzambi"}}],
        },
        {
            "type": {"text": "Yellow Card", "type": "yellow-card"},
            "shortText": "John McGinn Yellow Card",
            "clock": {"value": 1242.0, "displayValue": "21'"},
            "scoringPlay": False,
            "team": {"id": "362"},
            "participants": [{"athlete": {"id": "162843", "displayName": "John McGinn"}}],
        },
    ],
}

SAMPLE_STANDINGS = {
    "children": [
        {
            "standings": {
                "seasonDisplayName": "2026-27 English Premier League",
                "entries": [
                    {
                        "team": {"id": "359", "displayName": "Arsenal", "shortDisplayName": "Arsenal", "abbreviation": "ARS", "logos": [{"href": "https://a.espncdn.com/i/teamlogos/soccer/500/359.png"}]},
                        "note": {"color": "#81D6AC", "description": "Champions League"},
                        "stats": [
                            {"name": "rank", "value": 1},
                            {"name": "gamesPlayed", "value": 16},
                            {"name": "wins", "value": 11},
                            {"name": "ties", "value": 4},
                            {"name": "losses", "value": 1},
                            {"name": "pointsFor", "value": 28},
                            {"name": "pointsAgainst", "value": 14},
                            {"name": "pointDifferential", "value": 14},
                            {"name": "points", "value": 37},
                        ],
                    }
                ],
            }
        }
    ]
}


@pytest.fixture
def client():
    app.config["TESTING"] = True
    with app.test_client() as test_client:
        yield test_client


def _mock_resp(payload, status_code=200):
    r = MagicMock()
    r.status_code = status_code
    r.json.return_value = payload
    return r


def test_parse_espn_game_id():
    assert espn_soccer.parse_espn_game_id("espn-epl-401879202") == ("epl", "401879202")
    assert espn_soccer.parse_espn_game_id("espn-laliga-401882765") == ("laliga", "401882765")
    assert espn_soccer.parse_espn_game_id("apifb-123") == (None, None)


def test_get_league_scoreboard_caches_with_swr():
    local_cache = Cache()
    with patch.object(espn_soccer.session, "get", return_value=_mock_resp(SAMPLE_SCOREBOARD)) as mock_get:
        first = espn_soccer.get_league_scoreboard("epl", cache_obj=local_cache, date_str="2026-12-21")
        second = espn_soccer.get_league_scoreboard("epl", cache_obj=local_cache, date_str="2026-12-21")

    assert mock_get.call_count == 1
    assert len(first) == 1
    assert first[0]["id"] == "espn-epl-401879202"
    assert first[0]["homeScore"] == 0
    assert first[0]["awayScore"] == 2
    assert first[0]["status"] == "FINAL"
    assert len(second) == 1


def test_get_game_detail_parses_summary_and_caches_final_immutably():
    local_cache = Cache()
    with patch.object(espn_soccer.session, "get", return_value=_mock_resp(SAMPLE_SUMMARY)) as mock_get:
        first = espn_soccer.get_game_detail("espn-epl-401879202", cache_obj=local_cache)
        second = espn_soccer.get_game_detail("espn-epl-401879202", cache_obj=local_cache)

    assert mock_get.call_count == 1
    assert first["stats"]["possession"] == {"home": 68.1, "away": 31.9}
    assert first["stats"]["passAccuracy"] == {"home": 90, "away": 70}
    assert len(first["events"]) == 2
    assert first["events"][0]["detail"] == "Assist: J. Manzambi"
    assert first["lineups"]["away"]["starters"][0]["goals"] == 1
    assert second["id"] == "espn-epl-401879202"


def test_get_standings_parses_2026_27_table():
    local_cache = Cache()
    with patch.object(espn_soccer.session, "get", return_value=_mock_resp(SAMPLE_STANDINGS)):
        table = espn_soccer.get_standings("epl", cache_obj=local_cache, teams_by_slug={"arsenal": {"name": "Arsenal"}})
    assert table is not None
    assert table["dataSource"] == "espn"
    assert table["season"] == "2026-27"
    assert table["standings"][0]["team"] == "Arsenal"
    assert table["standings"][0]["teamSlug"] == "arsenal"
    assert table["standings"][0]["pts"] == 37
    assert table["standings"][0]["zone"] == "ucl"


def test_football_home_and_detail_routes_with_espn(client):
    game = espn_soccer._format_scoreboard_event(SAMPLE_SCOREBOARD["events"][0], "epl")
    standings = {
        "league": {"slug": "epl", "name": "Premier League", "season": "2026-27"},
        "zones": [],
        "standings": [{"rank": 1, "teamSlug": "arsenal", "team": "Arsenal", "pts": 37, "mp": 16, "gd": 14}],
        "season": "2026-27",
        "dataSource": "espn",
    }
    detail = dict(game)
    detail["lineups"] = {
        "home": {"formation": "4-2-3-1", "starters": [{"id": "espn-p-10", "player_id": "espn-p-10", "name": "R. Sanchez", "position": "GK", "is_starter": True}], "bench": []},
        "away": {"formation": "4-2-3-1", "starters": [{"id": "espn-p-382839", "player_id": "espn-p-382839", "name": "Alysson", "position": "FWD", "is_starter": True}], "bench": []},
    }
    detail["stats"] = {"possession": {"home": 68.1, "away": 31.9}}
    detail["events"] = [{"minute": 9, "type": "goal", "player": "Alysson", "detail": "Assist: J. Manzambi"}]
    detail["cirEvents"] = [{"minute": 9, "type": "goal", "team_id": "362", "player_id": "espn-p-382839", "is_home": False}]

    with patch.object(espn_soccer, "is_live_api_enabled", return_value=True), \
         patch.object(espn_soccer, "get_league_scoreboard", return_value=[game]), \
         patch.object(espn_soccer, "get_standings", return_value=standings), \
         patch.object(espn_soccer, "get_game_detail", return_value=detail):
        res_home = client.get("/api/football/home?league=epl")
        assert res_home.status_code == 200
        h = res_home.get_json()
        assert h["dataSource"] == "espn"
        assert h["standingsSeason"] == "2026-27"
        assert h["current"][0]["id"] == "espn-epl-401879202"

        res_det = client.get("/api/football/games/espn-epl-401879202")
        assert res_det.status_code == 200
        d = res_det.get_json()
        assert d["stats"]["possession"] == {"home": 68.1, "away": 31.9}
        assert "cirSnapshot" in d
        assert "cirEvents" not in d

        res_rat = client.get("/api/matches/espn-epl-401879202/ratings?sport=football")
        assert res_rat.status_code == 200
        assert "espn-p-382839" in res_rat.get_json()["players"]
