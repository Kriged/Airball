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
                {"starter": True, "jersey": "1", "formationPlace": "1", "athlete": {"id": "10", "displayName": "R. Sanchez"}, "position": {"abbreviation": "G"}},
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
    uniform_payload = {
        "items": [
            {"homeAway": "home", "uniform": {"type": "home", "color": "034694", "alternateColor": "ffffff"}},
            {"homeAway": "away", "uniform": {"type": "away", "color": "f5f2dc", "alternateColor": "000000"}},
        ]
    }
    core_stats_home = {
        "splits": {"categories": [{"name": "offensive", "stats": [
            {"name": "expectedGoals", "value": 1.42},
            {"name": "bigChanceCreated", "value": 2.0},
        ]}]}
    }
    core_stats_away = {
        "splits": {"categories": [{"name": "offensive", "stats": [
            {"name": "expectedGoals", "value": 0.876},
            {"name": "bigChanceCreated", "value": 1.0},
        ]}]}
    }

    def _fake_get(url, *args, **kwargs):
        if "/summary" in url:
            return _mock_resp(SAMPLE_SUMMARY)
        if "/momentum" in url:
            return _mock_resp({
                "items": [
                    {
                        "clock": 60.0,
                        "addedClock": 0.0,
                        "displayClock": "1'",
                        "period": 1,
                        "probability": 0.0425,
                        "competitor": {"$ref": "https://sports.core.api.espn.com/v2/sports/soccer/leagues/eng.1/events/401879202/competitions/401879202/competitors/363?lang=en&region=us"},
                    },
                    {
                        "clock": 540.0,
                        "addedClock": 0.0,
                        "displayClock": "9'",
                        "period": 1,
                        "probability": 0.095,
                        "competitor": {"$ref": "https://sports.core.api.espn.com/v2/sports/soccer/leagues/eng.1/events/401879202/competitions/401879202/competitors/362?lang=en&region=us"},
                    },
                ]
            })
        if "/competitors/363/statistics" in url:
            return _mock_resp(core_stats_home)
        if "/competitors/362/statistics" in url:
            return _mock_resp(core_stats_away)
        return _mock_resp(uniform_payload)

    with patch.object(espn_soccer.session, "get", side_effect=_fake_get) as mock_get:
        first = espn_soccer.get_game_detail("espn-epl-401879202", cache_obj=local_cache)
        second = espn_soccer.get_game_detail("espn-epl-401879202", cache_obj=local_cache)

    assert mock_get.call_count == 5
    assert first["stats"]["possession"] == {"home": 68.1, "away": 31.9}
    assert first["stats"]["passAccuracy"] == {"home": 90, "away": 70}
    assert first["stats"]["xG"] == {"home": 1.42, "away": 0.88}
    assert first["stats"]["bigChances"] == {"home": 2, "away": 1}
    assert first["momentumSource"] == "espn"
    assert len(first["momentum"]) == 2
    assert first["momentum"][0]["team"] == "home"
    assert first["momentum"][0]["value"] == 50.0
    assert first["momentum"][1]["team"] == "away"
    assert first["momentum"][1]["value"] == -100.0
    assert len(first["events"]) == 2
    assert first["events"][0]["detail"] == "Assist: J. Manzambi"
    assert first["lineups"]["home"]["starters"][0]["formationPlace"] == "1"
    assert first["lineups"]["away"]["starters"][0]["goals"] == 1
    assert first["homeKitColor"] == "#034694"
    assert first["awayKitColor"] == "#f5f2dc"
    assert first["awayKitType"] == "away"
    assert second["id"] == "espn-epl-401879202"
    assert len(second["momentum"]) == 2


def test_resolve_match_kit_colors_uses_uniforms_and_falls_back_on_clash():
    # Arsenal (red) vs Man Utd (red default, blue match-worn uniform)
    worn = espn_soccer._resolve_match_kit_colors(
        "#e20520", "#003399", "#da020e", "#4169e1",
        uniforms={
            "home": {"type": "home", "color": "#ff0000", "alternateColor": "#ffffff"},
            "away": {"type": "away", "color": "#0b3ca8"},
        },
    )
    assert worn["homeKitColor"] == "#ff0000"
    assert worn["awayKitColor"] == "#0b3ca8"
    assert worn["awayKitType"] == "away"

    # Brighton (blue) vs Ipswich (blue default, no uniform published yet) -> away alternate
    clash = espn_soccer._resolve_match_kit_colors("#0606fa", "#005f60", "#0000fa", "#f5f2dc")
    assert clash["homeKitColor"] == "#0606fa"
    assert clash["awayKitColor"] == "#f5f2dc"
    assert clash["awayKitType"] == "away"

    # Arsenal (red) vs Liverpool (red default, no away alt) -> high-contrast neutral fallback
    no_alt = espn_soccer._resolve_match_kit_colors("#e20520", "#003399", "#c8102e", "")
    assert no_alt["homeKitColor"] == "#e20520"
    assert no_alt["awayKitColor"] == "#f8fafc"


def test_normalize_rosters_preserves_substitutions_and_sub_role():
    rosters = [
        {
            "homeAway": "away",
            "formation": "4-2-3-1",
            "team": {"id": "360"},
            "roster": [
                {
                    "starter": True,
                    "jersey": "7",
                    "formationPlace": "11",
                    "athlete": {"id": "231167", "displayName": "Mason Mount"},
                    "position": {"abbreviation": "AM-L"},
                    "subbedIn": False,
                    "subbedOut": True,
                    "subbedOutFor": {"jersey": "13", "athlete": {"id": "366781", "displayName": "Patrick Dorgu"}},
                    "plays": [{"substitution": True, "clock": {"displayValue": "45'"}}],
                },
                {
                    "starter": False,
                    "jersey": "13",
                    "formationPlace": "0",
                    "athlete": {"id": "366781", "displayName": "Patrick Dorgu"},
                    "position": {"abbreviation": "SUB"},
                    "subbedIn": True,
                    "subbedOut": False,
                    "subbedInFor": {"jersey": "7", "athlete": {"id": "231167", "displayName": "Mason Mount"}},
                    "plays": [{"substitution": True, "clock": {"displayValue": "45'"}}],
                },
                {
                    "starter": False,
                    "jersey": "16",
                    "formationPlace": "0",
                    "athlete": {"id": "999", "displayName": "Amad Diallo"},
                    "position": {"abbreviation": "SUB"},
                    "subbedIn": False,
                    "subbedOut": False,
                },
            ],
        }
    ]
    out = espn_soccer._normalize_rosters(rosters, "359", "360")
    starter = out["away"]["starters"][0]
    sub_in = out["away"]["bench"][0]
    unused = out["away"]["bench"][1]

    assert starter["formationPlace"] == "11"
    assert starter["detailedPos"] == "AM-L"
    assert starter["subbedOut"] is True
    assert starter["subMinute"] == "45'"
    assert starter["subbedOutFor"]["name"] == "Patrick Dorgu"

    assert sub_in["position"] == "SUB"
    assert sub_in["formationPlace"] is None
    assert sub_in["subbedIn"] is True
    assert sub_in["subMinute"] == "45'"
    assert sub_in["subbedInFor"]["name"] == "Mason Mount"

    assert unused["position"] == "SUB"
    assert unused["subbedIn"] is False
    assert unused["subMinute"] is None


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


def test_espn_scoreboard_does_not_cache_empty_on_transient_error():
    local_cache = Cache()
    with patch.object(espn_soccer, "_fetch_scoreboard_raw", return_value={}):
        empty = espn_soccer.get_league_scoreboard("epl", cache_obj=local_cache)
    assert empty == []
    assert local_cache.get("espn:soccer:epl:slate_v1") is None

    # Warm with real games, then simulate transient ESPN outage
    with patch.object(espn_soccer, "_fetch_scoreboard_raw", return_value=SAMPLE_SCOREBOARD):
        seeded = espn_soccer.get_league_scoreboard("epl", cache_obj=local_cache)
    assert len(seeded) == 1

    # Force soft expiry while still within hard expiry
    with local_cache.lock:
        local_cache.store["espn:soccer:epl:slate_v1"]["soft_expiry"] = 0

    with patch.object(espn_soccer, "_fetch_scoreboard_raw", return_value={}):
        preserved = espn_soccer.get_league_scoreboard("epl", cache_obj=local_cache)
    assert len(preserved) == 1
    assert preserved[0]["id"] == "espn-epl-401879202"


def test_football_home_preserves_lkg_espn_when_provider_returns_empty(client):
    from backend.core.cache import cache as app_cache

    game = espn_soccer._format_scoreboard_event(SAMPLE_SCOREBOARD["events"][0], "epl")
    standings = {
        "league": {"slug": "epl", "name": "Premier League", "season": "2026-27"},
        "zones": [],
        "standings": [{"rank": 1, "teamSlug": "arsenal", "team": "Arsenal", "pts": 37, "mp": 16, "gd": 14}],
        "season": "2026-27",
        "dataSource": "espn",
    }

    app_cache.store.pop("football:espn:home:epl", None)
    app_cache.store.pop("football:espn:home:lkg:epl", None)

    with patch.object(espn_soccer, "is_live_api_enabled", return_value=True), \
         patch.object(espn_soccer, "get_league_scoreboard", return_value=[game]), \
         patch.object(espn_soccer, "get_standings", return_value=standings):
        first = client.get("/api/football/home?league=epl").get_json()
    assert first["dataSource"] == "espn"
    assert first["current"][0]["id"] == "espn-epl-401879202"

    # Drop primary key to simulate hard expiry, then return [] from ESPN
    app_cache.store.pop("football:espn:home:epl", None)
    with patch.object(espn_soccer, "is_live_api_enabled", return_value=True), \
         patch.object(espn_soccer, "get_league_scoreboard", return_value=[]):
        second = client.get("/api/football/home?league=epl").get_json()
    assert second["dataSource"] == "espn"
    assert second["current"][0]["id"] == "espn-epl-401879202"

    app_cache.store.pop("football:espn:home:epl", None)
    app_cache.store.pop("football:espn:home:lkg:epl", None)


def test_get_standings_computes_form_and_normalizes_zone_colors():
    local_cache = Cache()
    league_meta = {
        "slug": "epl",
        "name": "Premier League",
        "zones": [
            {"key": "ucl", "label": "Champions League", "color": "#2563EB", "from": 1, "to": 4},
            {"key": "uel", "label": "Europa League", "color": "#EA580C", "from": 5, "to": 5},
        ],
    }
    standings_payload = {
        "children": [
            {
                "standings": {
                    "seasonDisplayName": "2026-27 English Premier League",
                    "entries": [
                        {
                            "team": {"id": "359", "displayName": "Arsenal", "abbreviation": "ARS"},
                            "note": {"color": "#81D6AC", "description": "Champions League"},
                            "stats": [{"name": "rank", "value": 1}, {"name": "gamesPlayed", "value": 2}, {"name": "wins", "value": 2}, {"name": "points", "value": 6}],
                        },
                        {
                            "team": {"id": "357", "displayName": "Leeds United", "abbreviation": "LEE"},
                            "note": {"color": "##B5E7CE", "description": "Europa League"},
                            "stats": [{"name": "rank", "value": 5}, {"name": "gamesPlayed", "value": 2}, {"name": "wins", "value": 1}, {"name": "losses", "value": 1}, {"name": "points", "value": 3}],
                        },
                    ],
                }
            }
        ]
    }
    mock_games = [
        {"id": "espn-epl-1", "status": "FINAL", "isoDate": "2026-12-01T15:00Z", "homeId": "359", "awayId": "357", "homeScore": 2, "awayScore": 0},
        {"id": "espn-epl-2", "status": "FINAL", "isoDate": "2026-12-08T15:00Z", "homeId": "357", "awayId": "359", "homeScore": 1, "awayScore": 1},
    ]

    with patch.object(espn_soccer.session, "get", return_value=_mock_resp(standings_payload)), \
         patch.object(espn_soccer, "get_league_calendar_dates", return_value=["2026-12-01", "2026-12-08"]), \
         patch.object(espn_soccer, "get_games_for_dates", return_value=mock_games):
        table = espn_soccer.get_standings("epl", cache_obj=local_cache, league_meta=league_meta)

    assert table["standings"][0]["form"] == ["W", "D"]
    assert table["standings"][0]["zone"] == "ucl"
    assert table["standings"][0]["zoneColor"] == "#2563eb"
    assert table["standings"][1]["form"] == ["L", "D"]
    assert table["standings"][1]["zone"] == "uel"
    assert table["standings"][1]["zoneColor"] == "#ea580c"

    assert espn_soccer._sanitize_zone_color("##B5E7CE") == "#b5e7ce"
    assert espn_soccer._infer_zone("Knockout phase playoffs - unseeded") == "playoff_unseeded"
    assert espn_soccer._infer_zone("Eliminated") == "eliminated"


def test_normalize_boxscore_stats_extracts_xg_only_when_present():
    with_xg = {
        "teams": [
            {"team": {"id": "1"}, "statistics": [{"name": "possessionPct", "displayValue": "55"}, {"name": "expectedGoals", "displayValue": "1.84"}]},
            {"team": {"id": "2"}, "statistics": [{"name": "possessionPct", "displayValue": "45"}, {"name": "expectedGoals", "displayValue": "0.72"}]},
        ]
    }
    stats = espn_soccer._normalize_boxscore_stats(with_xg, "1")
    assert stats["xG"] == {"home": 1.84, "away": 0.72}

    without_xg = {
        "teams": [
            {"team": {"id": "1"}, "statistics": [{"name": "possessionPct", "displayValue": "55"}]},
            {"team": {"id": "2"}, "statistics": [{"name": "possessionPct", "displayValue": "45"}]},
        ]
    }
    stats_no_xg = espn_soccer._normalize_boxscore_stats(without_xg, "1")
    assert "xG" not in stats_no_xg


def test_get_league_matchdays_clusters_uefa_dates():
    local_cache = Cache()
    whitelist = {
        "eventDate": {
            "dates": [
                "2026-09-08T07:00Z",
                "2026-09-09T07:00Z",
                "2026-09-10T07:00Z",
                "2027-01-19T08:00Z",
                "2027-01-20T08:00Z",
            ]
        }
    }
    with patch.object(espn_soccer.session, "get", return_value=_mock_resp(whitelist)):
        md = espn_soccer.get_league_matchdays("ucl", cache_obj=local_cache)

    assert md["league"] == "ucl"
    assert len(md["dates"]) == 5
    assert len(md["matchdays"]) == 2
    assert md["matchdays"][0]["dates"] == ["2026-09-08", "2026-09-09", "2026-09-10"]
    assert md["matchdays"][1]["dates"] == ["2027-01-19", "2027-01-20"]
    assert md["matchdays"][0]["label"] == "Matchday 1"
    assert md["matchdays"][1]["label"] == "Matchday 2"


def test_final_game_missing_xg_is_not_frozen_immutably():
    local_cache = Cache()
    uniform_payload = {"items": []}

    def _fail_core(url, *args, **kwargs):
        if "/summary" in url:
            return _mock_resp(SAMPLE_SUMMARY)
        if "/competitors/" in url:
            return _mock_resp({}, status_code=503)
        return _mock_resp(uniform_payload)

    with patch.object(espn_soccer.session, "get", side_effect=_fail_core):
        first = espn_soccer.get_game_detail("espn-epl-401879202", cache_obj=local_cache)

    assert "xG" not in first["stats"]
    assert local_cache.get("espn:soccer:final_game:v5:espn-epl-401879202") is None

    # Verify short TTL was used (not the 7-day immutable final TTL)
    swr_entry = local_cache.store["espn:soccer:game_detail:v5:espn-epl-401879202"]
    assert swr_entry["soft_expiry"] - swr_entry["hard_expiry"] <= 0
    assert (swr_entry["soft_expiry"] - __import__("time").time()) <= espn_soccer.DETAIL_FINAL_NO_XG_TTL + 5

    # Now simulate ESPN Core returning xG and momentum once the short SWR entries expire
    local_cache.store.pop("espn:soccer:game_detail:v5:espn-epl-401879202", None)
    local_cache.store.pop("espn:soccer:momentum:v1:401879202", None)
    core_ok_h = {"splits": {"categories": [{"stats": [{"name": "expectedGoals", "displayValue": "1.65"}]}]}}
    core_ok_a = {"splits": {"categories": [{"stats": [{"name": "expectedGoals", "value": 0.91}]}]}}

    def _ok_core(url, *args, **kwargs):
        if "/summary" in url:
            return _mock_resp(SAMPLE_SUMMARY)
        if "/momentum" in url:
            return _mock_resp({
                "items": [
                    {
                        "clock": 60.0,
                        "displayClock": "1'",
                        "period": 1,
                        "probability": 0.05,
                        "competitor": {"$ref": "https://sports.core.api.espn.com/v2/sports/soccer/leagues/eng.1/events/401879202/competitions/401879202/competitors/363"},
                    }
                ]
            })
        if "/competitors/363/statistics" in url:
            return _mock_resp(core_ok_h)
        if "/competitors/362/statistics" in url:
            return _mock_resp(core_ok_a)
        return _mock_resp(uniform_payload)

    with patch.object(espn_soccer.session, "get", side_effect=_ok_core):
        second = espn_soccer.get_game_detail("espn-epl-401879202", cache_obj=local_cache)

    assert second["stats"]["xG"] == {"home": 1.65, "away": 0.91}
    assert len(second["momentum"]) == 1
    assert local_cache.get("espn:soccer:final_game:v5:espn-epl-401879202") is not None


def test_provider_key_scopes_espn_core_soccer_stats_per_league():
    from backend.core.provider_client import FailFastSession

    epl_url = (
        "https://sports.core.api.espn.com/v2/sports/soccer/leagues/eng.1"
        "/events/401878739/competitions/401878739/competitors/331/statistics"
    )
    laliga_url = (
        "https://sports.core.api.espn.com/v2/sports/soccer/leagues/esp.1"
        "/events/401882759/competitions/401882759/competitors/101/statistics"
    )
    assert FailFastSession.provider_key(epl_url) == "espn:eng.1:statistics"
    assert FailFastSession.provider_key(laliga_url) == "espn:esp.1:statistics"


def test_parse_clock_parts_and_key_event_added_time():
    assert espn_soccer._parse_clock_parts("9'") == (9, 0)
    assert espn_soccer._parse_clock_parts("45'+3'") == (45, 3)
    assert espn_soccer._parse_clock_parts("90'+11'") == (90, 11)
    assert espn_soccer._parse_clock_parts("") == (None, 0)

    raw_events = [
        {
            "type": {"text": "Goal - Header", "type": "goal---header"},
            "shortText": "Kevin Danso Goal - Header",
            "clock": {"value": 5400.0, "displayValue": "90'+5'"},
            "scoringPlay": True,
            "team": {"id": "363"},
            "participants": [{"athlete": {"id": "123", "displayName": "Kevin Danso"}}],
        }
    ]
    events, goals, _ = espn_soccer._normalize_key_events(
        raw_events, "363", "362", "CHE", "AVL", "chelsea", "aston-villa"
    )
    assert events[0]["minute"] == 90
    assert events[0]["addedTime"] == 5
    assert goals[0]["minute"] == 90
    assert goals[0]["addedTime"] == 5


def test_normalize_momentum_sorts_caps_and_signs():
    raw_items = [
        {"minute": 46, "addedTime": 0, "period": 2, "clock": "46'", "competitorId": "362", "prob": 0.12},
        {"minute": 45, "addedTime": 2, "period": 1, "clock": "45'+2'", "competitorId": "363", "prob": 0.0425},
        {"minute": 45, "addedTime": 0, "period": 1, "clock": "45'", "competitorId": "363", "prob": 0.0},
        {"minute": 10, "addedTime": 0, "period": 1, "clock": "10'", "competitorId": "999", "prob": 0.05},
    ]
    points = espn_soccer._normalize_momentum(raw_items, "363", "362")
    assert [p["clock"] for p in points] == ["45'", "45'+2'", "46'"]
    assert points[0]["value"] == 0.0
    assert points[1]["team"] == "home"
    assert points[1]["addedTime"] == 2
    assert points[1]["value"] == 50.0
    assert points[2]["team"] == "away"
    assert points[2]["value"] == -100.0


def test_legacy_final_cache_entry_is_upgraded_with_momentum():
    local_cache = Cache()
    legacy_detail = {
        "id": "espn-epl-401879202",
        "espnId": "401879202",
        "status": "FINAL",
        "homeId": "363",
        "awayId": "362",
        "stats": {"possession": {"home": 60, "away": 40}, "xG": {"home": 1.2, "away": 0.8}},
    }
    final_key = "espn:soccer:final_game:v5:espn-epl-401879202"
    local_cache.set(final_key, legacy_detail, ttl=3600, swr_ttl=7200)

    def _fake_get(url, *args, **kwargs):
        assert "/momentum" in url
        return _mock_resp({
            "items": [
                {
                    "clock": 120.0,
                    "displayClock": "2'",
                    "period": 1,
                    "probability": 0.085,
                    "competitor": {"$ref": "https://sports.core.api.espn.com/v2/sports/soccer/leagues/eng.1/events/401879202/competitions/401879202/competitors/363"},
                }
            ]
        })

    with patch.object(espn_soccer.session, "get", side_effect=_fake_get) as mock_get:
        upgraded = espn_soccer.get_game_detail("espn-epl-401879202", cache_obj=local_cache)
        cached_again = espn_soccer.get_game_detail("espn-epl-401879202", cache_obj=local_cache)

    assert mock_get.call_count == 1
    assert upgraded["momentumSource"] == "espn"
    assert upgraded["momentum"][0]["value"] == 100.0
    assert cached_again["momentum"][0]["value"] == 100.0


def test_final_game_missing_momentum_does_not_freeze_recent_match():
    local_cache = Cache()
    today_iso = __import__("datetime").datetime.now(__import__("datetime").timezone.utc).date().isoformat()
    recent_summary = __import__("copy").deepcopy(SAMPLE_SUMMARY)
    recent_summary["header"]["competitions"][0]["date"] = f"{today_iso}T15:00Z"

    def _fake_get(url, *args, **kwargs):
        if "/summary" in url:
            return _mock_resp(recent_summary)
        if "/momentum" in url:
            return _mock_resp({"items": []})
        if "/competitors/363/statistics" in url:
            return _mock_resp({"splits": {"categories": [{"stats": [{"name": "expectedGoals", "value": 1.1}]}]}})
        if "/competitors/362/statistics" in url:
            return _mock_resp({"splits": {"categories": [{"stats": [{"name": "expectedGoals", "value": 0.7}]}]}})
        return _mock_resp({"items": []})

    with patch.object(espn_soccer.session, "get", side_effect=_fake_get):
        first = espn_soccer.get_game_detail("espn-epl-401879202", cache_obj=local_cache)

    assert first["stats"]["xG"] == {"home": 1.1, "away": 0.7}
    assert first["momentum"] == []
    assert "_momentumPending" not in first
    assert local_cache.get("espn:soccer:final_game:v5:espn-epl-401879202") is None


def test_get_player_match_stats_parses_all_categories_and_formats_values():
    local_cache = Cache()
    local_cache.set(
        "espn:soccer:final_game:v5:espn-epl-401879202",
        {
            "id": "espn-epl-401879202",
            "status": "FINAL",
            "homeId": "363",
            "awayId": "362",
            "lineups": {
                "home": {"starters": [], "bench": []},
                "away": {
                    "starters": [
                        {"id": "espn-p-308524", "player_id": "espn-p-308524", "team_id": "362", "name": "Test Player"}
                    ],
                    "bench": [],
                },
            },
        },
        ttl=600,
        swr_ttl=1200,
    )
    sample_core_stats = {
        "splits": {
            "categories": [
                {
                    "name": "general",
                    "displayName": "General",
                    "stats": [
                        {"name": "appearances", "displayName": "Appearances", "value": 1.0, "displayValue": "1"},
                        {"name": "minutes", "displayName": "Minutes", "value": 88.0, "displayValue": "88"},
                        {"name": "passPct", "displayName": "Pass Percentage", "value": 0.727, "displayValue": "0.7"},
                        {"name": "dnp", "displayName": "Did Not Play", "value": 0.0, "displayValue": "0"},
                    ],
                },
                {
                    "name": "offensive",
                    "displayName": "Offensive",
                    "stats": [
                        {"name": "totalGoals", "displayName": "Total Goals", "value": 1.0, "displayValue": "1"},
                        {"name": "goalAssists", "displayName": "Assists", "value": 0.0, "displayValue": "0"},
                        {"name": "expectedGoals", "displayName": "Expected Goals", "value": 0.119, "displayValue": "0.12"},
                        {"name": "shotAssists", "displayName": "Shot Assists", "value": 3.0, "displayValue": "3"},
                        {"name": "penaltyKickPct", "displayName": "Penatly Kick Percentage", "value": 0.0, "displayValue": "0.0"},
                    ],
                },
                {
                    "name": "defensive",
                    "displayName": "Defensive",
                    "stats": [
                        {"name": "effectiveTackles", "displayName": "Tackles Won", "value": 2.0, "displayValue": "2"},
                    ],
                },
            ]
        }
    }

    with patch.object(espn_soccer.session, "get", return_value=_mock_resp(sample_core_stats)) as mock_get:
        res = espn_soccer.get_player_match_stats("espn-epl-401879202", "espn-p-308524", cache_obj=local_cache)
        res_cached = espn_soccer.get_player_match_stats("espn-epl-401879202", "espn-p-308524", cache_obj=local_cache)

    assert mock_get.call_count == 1
    assert "/competitors/362/roster/308524/statistics/0" in mock_get.call_args[0][0]
    assert res == res_cached
    assert res["played"] is True
    assert res["totalStats"] == 10
    assert res["nonZeroCount"] == 7
    assert [c["key"] for c in res["categories"]] == ["offensive", "defensive", "general"]
    assert res["summary"]["goals"] == 1
    assert res["summary"]["xG"] == 0.12
    assert res["summary"]["keyPasses"] == 3
    assert res["summary"]["passAccuracy"] == 72.7
    gen_map = {s["name"]: s for s in next(c for c in res["categories"] if c["key"] == "general")["stats"]}
    assert gen_map["passPct"]["displayValue"] == "72.7%"
    off_map = {s["name"]: s for s in next(c for c in res["categories"] if c["key"] == "offensive")["stats"]}
    assert off_map["penaltyKickPct"]["label"] == "Penalty Kick Percentage"
    assert off_map["shotAssists"]["label"] == "Key Passes (Shot Assists)"


def test_player_match_stats_route_validation_and_final_header(client):
    payload = {
        "gameId": "espn-epl-401879202",
        "playerId": "espn-p-308524",
        "teamId": "362",
        "status": "FINAL",
        "dataSource": "espn",
        "played": True,
        "totalStats": 1,
        "nonZeroCount": 1,
        "summary": {"goals": 1, "minutes": 90},
        "categories": [
            {
                "key": "offensive",
                "label": "Offensive",
                "nonZeroCount": 1,
                "totalCount": 1,
                "stats": [{"name": "totalGoals", "label": "Total Goals", "displayValue": "1", "value": 1.0, "isNonZero": True}],
            }
        ],
    }

    bad_team = client.get("/api/football/games/espn-epl-401879202/players/espn-p-308524/stats?team_id=abc")
    assert bad_team.status_code == 400

    bad_pid = client.get("/api/football/games/espn-epl-401879202/players/not-an-id/stats")
    assert bad_pid.status_code == 400

    with patch.object(espn_soccer, "get_player_match_stats", return_value=payload):
        res = client.get("/api/football/games/espn-epl-401879202/players/espn-p-308524/stats?team_id=362")
    assert res.status_code == 200
    assert res.get_json()["summary"]["goals"] == 1
    assert "s-maxage=86400" in res.headers.get("Cache-Control", "")


def test_batch_players_match_stats_route(client):
    def _fake_one(gid, pid, *, team_id=None, cache_obj=None, teams_by_slug=None):
        return {
            "gameId": gid,
            "playerId": pid,
            "teamId": team_id,
            "status": "FINAL",
            "played": True,
            "totalStats": 1,
            "nonZeroCount": 1,
            "summary": {"goals": 0, "minutes": 90},
            "categories": [{"key": "general", "label": "General", "nonZeroCount": 1, "totalCount": 1, "stats": []}],
        }

    bad = client.get("/api/football/games/espn-epl-401879202/players/stats?team_id=abc&ids=espn-p-1")
    assert bad.status_code == 400

    missing_ids = client.get("/api/football/games/espn-epl-401879202/players/stats?team_id=362")
    assert missing_ids.status_code == 400

    with patch.object(espn_soccer, "get_player_match_stats", side_effect=_fake_one):
        res = client.get("/api/football/games/espn-epl-401879202/players/stats?team_id=362&ids=espn-p-1,espn-p-2")
    assert res.status_code == 200
    body = res.get_json()
    assert set(body["players"].keys()) == {"espn-p-1", "espn-p-2"}
    assert "s-maxage=86400" in res.headers.get("Cache-Control", "")


def test_football_home_skips_form_and_mock_top_performers(client):
    from backend.core.cache import cache as app_cache

    with app_cache.lock:
        app_cache.store.pop("football:espn:home:epl", None)
        app_cache.store.pop("football:espn:home:lkg:epl", None)

    game = espn_soccer._format_scoreboard_event(SAMPLE_SCOREBOARD["events"][0], "epl")
    standings = {
        "league": {"slug": "epl", "name": "Premier League", "season": "2026-27"},
        "zones": [],
        "standings": [{"rank": 1, "teamSlug": "arsenal", "team": "Arsenal", "pts": 37, "mp": 16, "gd": 14}],
        "season": "2026-27",
        "dataSource": "espn",
    }
    with patch.object(espn_soccer, "is_live_api_enabled", return_value=True), \
         patch.object(espn_soccer, "get_league_scoreboard", return_value=[game]), \
         patch.object(espn_soccer, "get_standings", return_value=standings) as mock_standings:
        res = client.get("/api/football/home?league=epl")
    assert res.status_code == 200
    assert mock_standings.call_args.kwargs.get("include_form") is False
    assert res.get_json()["topPerformers"] == []


