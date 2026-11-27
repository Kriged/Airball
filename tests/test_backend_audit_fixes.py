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
    cache.store.pop("nfl:game_detail_nfl1", None)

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
