"""
Regression tests for backend audit fixes:
- Security date validation and safe env parsing
- DailyRateLimiter remaining property reset after window expiry
- ESPN NBA/NFL/UFC, BallDontLie, and API-Sports edge cases (nulls, empty lists, bad types)
"""
import time
import pytest

from backend.app import app
from backend.core.cache import cache
from backend.core.rate_limiter import DailyRateLimiter
from backend.core.security import get_client_ip
from backend.adapters import apisports_nfl, balldontlie, espn_nba, espn_nfl


@pytest.fixture
def client():
    app.config["TESTING"] = True
    with app.test_client() as c:
        yield c


def test_security_rejects_invalid_calendar_dates_with_400(client):
    for bad_date in ("2026-02-30", "2026-99-99", "2026-1023", "202610-23"):
        res = client.get(f"/api/nba/games/today?date={bad_date}&tz=Asia/Kolkata")
        assert res.status_code == 400, f"Expected 400 for {bad_date}, got {res.status_code}"
        assert "Invalid date" in res.get_json().get("error", "")


def test_security_get_client_ip_handles_invalid_proxy_depth(monkeypatch):
    monkeypatch.setenv("TRUSTED_PROXY_DEPTH", "invalid")
    with app.test_request_context("/api/health", headers={"X-Forwarded-For": "1.2.3.4"}):
        assert get_client_ip() == "1.2.3.4"


def test_daily_rate_limiter_remaining_resets_after_expiry():
    limiter = DailyRateLimiter(10)
    assert limiter.can_call() is True
    assert limiter.remaining == 9
    limiter.reset_at = time.time() - 1
    assert limiter.remaining == 10


def test_espn_nba_map_event_handles_none_venue_and_dict_score():
    ev = {
        "id": "123",
        "date": "2026-10-22T23:30:00Z",
        "status": {"type": {"state": "post", "completed": True, "detail": "Final"}},
        "competitions": [
            {
                "venue": None,
                "competitors": [
                    {"homeAway": "home", "score": {"value": 112}, "team": {"abbreviation": "NY", "name": "Knicks"}},
                    {"homeAway": "away", "score": "--", "team": {"abbreviation": "BOS", "name": "Celtics"}},
                ],
            }
        ],
    }
    mapped = espn_nba.map_espn_event(ev)
    assert mapped is not None
    assert mapped["homeScore"] == 112
    assert mapped["awayScore"] == 0
    assert mapped["arena"] == "NBA Arena"
    assert mapped["homeAbbr"] == "NYK"


def test_espn_nba_compute_players_skips_non_numeric_stats(monkeypatch):
    payload = {
        "categories": [{"name": "offensive", "names": ["avgPoints", "avgRebounds", "avgAssists"]}],
        "athletes": [
            {
                "athlete": {"id": "1", "displayName": "Test Player", "teamShortName": "LAL", "position": {"abbreviation": "G"}},
                "categories": [{"name": "offensive", "values": ["--", "5.5", None]}],
            }
        ],
    }

    class DummyResp:
        def json(self):
            return payload

    monkeypatch.setattr(espn_nba.session, "get", lambda *a, **kw: DummyResp())
    players = espn_nba.compute_players()
    assert len(players) == 1
    assert players[0]["ppg"] == 0
    assert players[0]["rpg"] == 5.5
    assert players[0]["apg"] == 0


def test_espn_nba_boxscore_and_shots_handle_empty_sections(client, monkeypatch):
    cache.store.pop("nba:box_empty1", None)
    cache.store.pop("nba:shots_empty1", None)
    cache.store.pop("nba:game_detail_v2_empty1", None)

    summary_payload = {
        "header": {"competitions": []},
        "boxscore": {"players": [{"team": {"id": "1"}, "statistics": []}]},
        "plays": [{"shootingPlay": True, "coordinate": None, "participants": []}],
    }

    class DummyResp:
        def json(self):
            return summary_payload

    monkeypatch.setattr(espn_nba.session, "get", lambda *a, **kw: DummyResp())

    assert client.get("/api/nba/games/empty1").status_code == 200
    assert client.get("/api/nba/games/empty1/boxscore").get_json() == {"home": [], "away": []}
    shots_res = client.get("/api/nba/games/empty1/shots")
    assert shots_res.status_code == 200
    assert isinstance(shots_res.get_json(), list)


def test_espn_nfl_handles_none_drives_and_empty_competitions(client, monkeypatch):
    cache.store.pop("nfl:game_detail_v2_nfl1", None)

    summary_payload = {
        "header": {"competitions": []},
        "drives": None,
        "scoringPlays": [],
    }

    class DummyResp:
        def json(self):
            return summary_payload

    monkeypatch.setattr(espn_nfl.session, "get", lambda *a, **kw: DummyResp())
    res = client.get("/api/nfl/games/nfl1")
    assert res.status_code == 200
    data = res.get_json()
    assert data["currentDrive"] is None
    assert data["homeScore"] == 0


def test_espn_ufc_sort_by_string_field_and_invalid_stat_leader(client):
    res_sort = client.get("/api/ufc/fighters?sort_by=stance&limit=10")
    assert res_sort.status_code == 200

    res_stat = client.get("/api/ufc/stats/leaders?stat=name")
    assert res_stat.status_code == 400
    assert "Invalid stat" in res_stat.get_json().get("error", "")


def test_balldontlie_formatters_handle_null_fields():
    player = balldontlie.format_player({"id": 1, "first_name": "A", "last_name": "B", "ppg": None, "rpg": None, "apg": None})
    assert player["ppg"] == 0.0
    assert player["rpg"] == 0.0
    assert player["apg"] == 0.0

    game = balldontlie.format_game({"id": 99, "status": "Scheduled", "period": None})
    assert game["status"] == "UPCOMING"


def test_apisports_formatters_handle_null_nested_dicts(monkeypatch):
    formatted = apisports_nfl.format_game({"game": {"id": 1, "date": None, "venue": None, "status": None}, "teams": None, "scores": {"home": None, "away": None}})
    assert formatted["id"] == "1"
    assert formatted["homeScore"] == 0
    assert formatted["awayScore"] == 0

    monkeypatch.setattr(
        apisports_nfl,
        "fetch_apisports",
        lambda *a, **kw: {"response": [{"conference": "AFC", "position": 1, "team": None, "games": None, "points": None}]},
    )
    standings = apisports_nfl.get_standings(season=2024)
    assert len(standings["AFC"]) == 1
    assert standings["AFC"][0]["wins"] == 0


def test_espn_nba_compute_games_list_reads_competition_status(monkeypatch):
    from backend.adapters import espn_nba

    class FakeResp:
        def json(self):
            return {
                "events": [
                    {
                        "id": "401909001",
                        "date": "2026-11-26T00:30Z",
                        "competitions": [
                            {
                                "status": {
                                    "type": {
                                        "name": "STATUS_FINAL",
                                        "state": "post",
                                        "completed": True,
                                    }
                                },
                                "venue": {"fullName": "State Farm Arena"},
                                "competitors": [
                                    {
                                        "homeAway": "home",
                                        "score": {"value": 111.0, "displayValue": "111"},
                                        "team": {"shortDisplayName": "Hawks", "abbreviation": "ATL"},
                                    },
                                    {
                                        "homeAway": "away",
                                        "score": {"value": 97.0, "displayValue": "97"},
                                        "team": {"shortDisplayName": "Celtics", "abbreviation": "BOS"},
                                    },
                                ],
                            }
                        ],
                    }
                ]
            }

    monkeypatch.setattr(espn_nba.session, "get", lambda *args, **kwargs: FakeResp())
    games = espn_nba.compute_games_list()
    assert len(games) == 1
    assert games[0]["status"] == "FINAL"
    assert games[0]["homeScore"] == 111
    assert games[0]["awayScore"] == 97


def test_espn_nba_compute_games_list_handles_statuses_missing_id_and_none_team(monkeypatch):
    class FakeResp:
        def json(self):
            return {
                "events": [
                    {
                        # Missing id -> should be skipped safely
                        "date": "2026-11-27T00:00Z",
                        "competitions": [{"competitors": []}],
                    },
                    {
                        "id": "postponed-1",
                        "date": "2026-11-27T01:00Z",
                        "status": {"type": {"name": "GAME_POSTPONED", "state": "pre"}},
                        "competitions": [
                            {
                                "competitors": [
                                    {"homeAway": "home", "team": None, "score": None},
                                    {"homeAway": "away", "team": {"shortDisplayName": "Celtics", "abbreviation": "BOS"}, "score": "0"},
                                ]
                            }
                        ],
                    },
                    {
                        "id": "delayed-1",
                        "date": "2026-11-27T02:00Z",
                        "competitions": [
                            {
                                "status": {"type": {"name": "WEATHER_DELAYED", "state": "in"}},
                                "competitors": [
                                    {"homeAway": "home", "team": {"shortDisplayName": "Knicks", "abbreviation": "NY"}, "score": 50},
                                    {"homeAway": "away", "team": {"shortDisplayName": "Heat", "abbreviation": "MIA"}, "score": 48},
                                ],
                            }
                        ],
                    },
                ]
            }

    monkeypatch.setattr(espn_nba.session, "get", lambda *args, **kwargs: FakeResp())
    games = espn_nba.compute_games_list()
    by_id = {g["id"]: g for g in games}

    assert len(games) == 2
    assert by_id["postponed-1"]["status"] == "POSTPONED"
    assert by_id["postponed-1"]["home"] == ""
    assert by_id["postponed-1"]["homeScore"] == 0
    assert by_id["delayed-1"]["status"] == "DELAYED"
    assert by_id["delayed-1"]["homeAbbr"] == "NYK"


def test_espn_nba_games_list_returns_503_on_upstream_outage(client, monkeypatch):
    cache.store.pop(espn_nba.GAMES_LIST_CACHE_KEY, None)

    def failing_get(*args, **kwargs):
        raise ConnectionError("ESPN unreachable")

    monkeypatch.setattr(espn_nba.session, "get", failing_get)

    res = client.get("/api/nba/games")
    assert res.status_code == 503
    assert res.headers.get("Retry-After") == "30"
    assert res.headers.get("Cache-Control") == "no-store"
    body = res.get_json()
    assert body["temporary_unavailable"] is True
    assert cache.get(espn_nba.GAMES_LIST_CACHE_KEY) is None


def test_espn_nba_playbyplay_and_boxscore_fields(client, monkeypatch):
    game_id = "pbp_box_test_1"
    for prefix in ("nba:summary_", "nba:pbp_", "nba:box_"):
        cache.store.pop(f"{prefix}{game_id}", None)

    summary_payload = {
        "header": {
            "competitions": [
                {
                    "competitors": [
                        {"homeAway": "home", "team": {"id": "18", "abbreviation": "NY"}},
                        {"homeAway": "away", "team": {"id": "2", "abbreviation": "BOS"}},
                    ]
                }
            ]
        },
        "plays": [
            {
                "id": "p1",
                "period": {"number": 2},
                "clock": {"displayValue": "05:12"},
                "team": {"id": "18"},
                "type": {"text": "Jump Shot"},
                "text": "Jalen Brunson makes 26-foot three point jumper",
                "awayScore": 30,
                "homeScore": 35,
                "shootingPlay": True,
                "scoringPlay": True,
                "pointsAttempted": 3,
            },
            {
                "id": "p2",
                "period": {"number": 2},
                "clock": {"displayValue": "05:00"},
                "team": {"id": "2"},
                "type": {"text": "Personal Foul"},
                "text": "Jayson Tatum personal foul",
                "awayScore": 30,
                "homeScore": 35,
                "shootingPlay": False,
                "scoringPlay": False,
            },
            {
                "id": "p3",
                "period": {"number": 4},
                "clock": {"displayValue": "01:10"},
                "team": {"id": "2"},
                "type": {"text": "Full Timeout"},
                "text": "Boston full timeout",
                "awayScore": 90,
                "homeScore": 92,
            },
            {
                "id": "p4",
                "period": {"number": 4},
                "clock": {"displayValue": "00:30"},
                "team": {"id": "18"},
                "type": {"text": "Driving Layup"},
                "text": "OG Anunoby makes driving layup",
                "awayScore": 90,
                "homeScore": 94,
                "shootingPlay": True,
                "scoringPlay": True,
                "pointsAttempted": 2,
            },
        ],
        "boxscore": {
            "players": [
                {
                    "team": {"id": "18", "abbreviation": "NY"},
                    "statistics": [
                        {
                            "names": ["MIN", "PTS", "REB", "AST", "STL", "BLK", "TO", "PF", "+/-", "FG", "3PT", "FT"],
                            "athletes": [
                                {
                                    "athlete": {"id": "3934672", "displayName": "Jalen Brunson"},
                                    "stats": ["36", "32", "4", "8", "1", "0", "2", "2", "+7", "11-20", "4-8", "6-6"],
                                }
                            ],
                        }
                    ],
                }
            ]
        },
    }

    class FakeResp:
        def json(self):
            return summary_payload

    monkeypatch.setattr(espn_nba.session, "get", lambda *a, **kw: FakeResp())

    pbp_res = client.get(f"/api/nba/games/{game_id}/playbyplay")
    assert pbp_res.status_code == 200
    pbp = pbp_res.get_json()
    assert len(pbp) == 4
    # Reversed order (newest first)
    assert pbp[0] == {
        "id": "p4",
        "q": 4,
        "time": "00:30",
        "team": "NYK",
        "type": "2PT",
        "text": "OG Anunoby makes driving layup",
        "score": "90-94",
        "highlight": True,
    }
    assert pbp[1]["type"] == "TIMEOUT"
    assert pbp[1]["team"] == "BOS"
    assert pbp[2]["type"] == "FOUL"
    assert pbp[3]["type"] == "3PT"
    assert pbp[3]["q"] == 2
    assert pbp[3]["team"] == "NYK"

    box_res = client.get(f"/api/nba/games/{game_id}/boxscore")
    assert box_res.status_code == 200
    box = box_res.get_json()
    assert box["home"][0]["id"] == "3934672"
    assert box["home"][0]["name"] == "Jalen Brunson"


def test_espn_nba_summary_coalesces_upstream_calls_and_edge_ttls(client, monkeypatch):
    game_id = "coalesce_401"
    for prefix in ("nba:summary_", "nba:game_detail_v2_", "nba:pbp_", "nba:box_", "nba:shots_"):
        cache.store.pop(f"{prefix}{game_id}", None)

    calls = {"count": 0}
    summary_payload = {
        "header": {
            "competitions": [
                {
                    "date": "2026-11-26T00:30Z",
                    "status": {"type": {"state": "in", "detail": "Q3 4:20"}, "displayClock": "4:20"},
                    "competitors": [
                        {"homeAway": "home", "score": "80", "team": {"id": "2", "abbreviation": "BOS", "displayName": "Boston Celtics"}},
                        {"homeAway": "away", "score": "75", "team": {"id": "13", "abbreviation": "LAL", "displayName": "Los Angeles Lakers"}},
                    ],
                }
            ]
        },
        "plays": [
            {
                "id": "10",
                "period": {"number": 3},
                "clock": {"displayValue": "4:20"},
                "team": {"id": "2"},
                "type": {"text": "Jump Shot"},
                "text": "Jaylen Brown makes 25-foot three point jumper",
                "awayScore": 75,
                "homeScore": 80,
                "shootingPlay": True,
                "scoringPlay": True,
                "pointsAttempted": 3,
                "coordinate": {"x": 25, "y": 10},
                "participants": [{"athlete": {"id": "99"}}],
            }
        ],
        "boxscore": {
            "players": [
                {
                    "team": {"id": "2", "abbreviation": "BOS"},
                    "statistics": [
                        {
                            "names": ["MIN", "PTS", "REB", "AST", "STL", "BLK", "TO", "PF", "+/-", "FG", "3PT", "FT"],
                            "athletes": [
                                {
                                    "athlete": {"id": "99", "displayName": "Jaylen Brown"},
                                    "stats": ["28", "22", "5", "3", "1", "0", "1", "2", "+5", "8-14", "3-6", "3-4"],
                                }
                            ],
                        }
                    ],
                }
            ]
        },
    }

    class FakeResp:
        def json(self):
            return summary_payload

    def counting_get(*args, **kwargs):
        calls["count"] += 1
        return FakeResp()

    monkeypatch.setattr(espn_nba.session, "get", counting_get)

    detail_res = client.get(f"/api/nba/games/{game_id}")
    pbp_res = client.get(f"/api/nba/games/{game_id}/playbyplay")
    box_res = client.get(f"/api/nba/games/{game_id}/boxscore")
    shots_res = client.get(f"/api/nba/games/{game_id}/shots")

    assert detail_res.status_code == 200
    assert pbp_res.status_code == 200
    assert box_res.status_code == 200
    assert shots_res.status_code == 200
    assert calls["count"] == 1

    # Verify shorter Vercel Edge CDN TTLs (< 120s) for live game-detail routes
    assert "s-maxage=30," in detail_res.headers["Cache-Control"]
    assert "s-maxage=15," in pbp_res.headers["Cache-Control"]
    assert "s-maxage=20," in box_res.headers["Cache-Control"]
    assert "s-maxage=20," in shots_res.headers["Cache-Control"]

