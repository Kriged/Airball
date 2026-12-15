import datetime
import pytest

from backend.app import app
from backend.core.cache import cache
from backend.adapters import espn_nba


@pytest.fixture
def client():
    app.config["TESTING"] = True
    with app.test_client() as c:
        yield c


@pytest.fixture(autouse=True)
def isolate_cache(monkeypatch):
    """Prevent tests from persisting to airball_cache.json and restore cache.store on teardown."""
    monkeypatch.setattr(cache, "_persist_locked", lambda: None)
    snapshot = dict(cache.store)
    yield
    cache.store.clear()
    cache.store.update(snapshot)


def test_date_cache_partition_ttls_past_today_upcoming(monkeypatch):
    import zoneinfo

    tz = zoneinfo.ZoneInfo("America/New_York")
    today = datetime.datetime.now(tz).date()
    past_date = (today - datetime.timedelta(days=3)).strftime("%Y-%m-%d")
    today_date = today.strftime("%Y-%m-%d")
    upcoming_date = (today + datetime.timedelta(days=3)).strftime("%Y-%m-%d")

    past_policy = espn_nba._resolve_nba_date_cache_policy(past_date, "America/New_York")
    today_policy = espn_nba._resolve_nba_date_cache_policy(today_date, "America/New_York")
    upcoming_policy = espn_nba._resolve_nba_date_cache_policy(upcoming_date, "America/New_York")

    assert past_policy["bucket"] == "past"
    assert past_policy["ttl_resolver"]([{"status": "FINAL"}]) == (21600, 86400)
    assert past_policy["ttl_resolver"]([{"status": "LIVE"}]) == (30, 300)

    assert today_policy["bucket"] == "today"
    assert today_policy["ttl_resolver"]([{"status": "LIVE"}]) == (20, 300)

    assert upcoming_policy["bucket"] == "upcoming"
    assert upcoming_policy["ttl_resolver"]([{"status": "UPCOMING"}]) == (600, 3600)

    # Verify HTTP response Cache-Control partitioning on ?date=
    monkeypatch.setattr(espn_nba, "compute_today_games", lambda *a, **kw: [{"id": "g1", "status": "FINAL"}])
    cache.store.pop(past_policy["cache_key"], None)
    cache.store.pop(upcoming_policy["cache_key"], None)

    res_past = client_res = app.test_client().get(f"/api/nba/games/today?date={past_date}&tz=America/New_York")
    assert res_past.status_code == 200
    assert "s-maxage=1800" in res_past.headers["Cache-Control"]

    res_up = app.test_client().get(f"/api/nba/games/today?date={upcoming_date}&tz=America/New_York")
    assert res_up.status_code == 200
    assert "s-maxage=300" in res_up.headers["Cache-Control"]


def test_bff_team_info_returns_season_averages(client, monkeypatch):
    cache.store.pop("nba:team_info_v2_BOS", None)
    cache.store.pop("nba:standings_raw_v1", None)
    cache.store.pop("nba:standings", None)

    standings_payload = {
        "children": [
            {
                "name": "Eastern Conference",
                "standings": {
                    "entries": [
                        {
                            "team": {"abbreviation": "BOS"},
                            "stats": [
                                {"name": "wins", "displayValue": "50"},
                                {"name": "losses", "displayValue": "15"},
                                {"name": "winPercent", "displayValue": ".769"},
                                {"name": "gamesBehind", "displayValue": "-"},
                                {"name": "streak", "displayValue": "W4"},
                                {"id": "901", "name": "last10", "displayValue": "8-2"},
                                {"type": "playoffseed", "value": 1},
                                {"name": "avgPointsFor", "value": 119.6, "displayValue": "119.6"},
                                {"name": "avgPointsAgainst", "value": 108.4, "displayValue": "108.4"},
                                {"name": "differential", "value": 11.2, "displayValue": "+11.2"},
                            ],
                        }
                    ]
                },
            }
        ]
    }

    class DummyResp:
        def __init__(self, payload):
            self._payload = payload

        def json(self):
            return self._payload

    monkeypatch.setattr(espn_nba.session, "get", lambda *a, **kw: DummyResp(standings_payload))

    res = client.get("/api/nba/team/BOS/info")
    assert res.status_code == 200
    data = res.get_json()
    assert data["abbr"] == "BOS"
    assert data["wins"] == 50
    assert data["losses"] == 15
    assert data["ppg"] == 119.6
    assert data["oppPpg"] == 108.4
    assert data["diff"] == 11.2


def test_bff_team_roster_hydrates_season_averages_and_splits(client, monkeypatch):
    cache.store.pop("nba:team_roster_v2_BOS", None)
    cache.store.pop("nba:byathlete_stats_v1", None)

    roster_payload = {
        "athletes": [
            {
                "id": "101",
                "displayName": "Star Forward",
                "jersey": "0",
                "position": {"abbreviation": "SF"},
                "displayHeight": "6' 8\"",
                "displayWeight": "210 lbs",
                "age": 27,
                "experience": {"years": 7},
            },
            {
                "id": "202",
                "displayName": "Bench Guard",
                "jersey": "11",
                "position": {"abbreviation": "PG"},
                "displayHeight": "6' 2\"",
                "displayWeight": "190 lbs",
                "age": 24,
                "experience": {"years": 2},
            },
        ]
    }

    byathlete_payload = {
        "categories": [
            {
                "name": "offensive",
                "names": ["avgPoints", "avgAssists", "fieldGoalPct", "threePointFieldGoalPct", "freeThrowPct"],
            },
            {
                "name": "general",
                "names": ["avgRebounds"],
            },
        ],
        "athletes": [
            {
                "athlete": {"id": "101"},
                "categories": [
                    {"name": "offensive", "values": [26.8, 5.1, 48.2, 38.4, 85.0]},
                    {"name": "general", "values": [8.4]},
                ],
            }
        ],
        "pagination": {"pages": 1},
    }

    overview_202_payload = {
        "statistics": {
            "splits": [
                {
                    "type": "season",
                    "categories": [
                        {
                            "name": "general",
                            "stats": [
                                {"name": "avgPoints", "value": 9.3},
                                {"name": "avgRebounds", "value": 2.4},
                                {"name": "avgAssists", "value": 3.8},
                                {"name": "fieldGoalPct", "value": 44.1},
                                {"name": "threePointFieldGoalPct", "value": 39.2},
                                {"name": "freeThrowPct", "value": 81.0},
                            ],
                        }
                    ],
                }
            ]
        }
    }

    class DummyResp:
        def __init__(self, payload):
            self._payload = payload

        def json(self):
            return self._payload

    def fake_get(url, *a, **kw):
        if "/roster" in url:
            return DummyResp(roster_payload)
        if "/statistics/byathlete" in url:
            return DummyResp(byathlete_payload)
        if "/athletes/202/overview" in url:
            return DummyResp(overview_202_payload)
        return DummyResp({})

    monkeypatch.setattr(espn_nba.session, "get", fake_get)

    res = client.get("/api/nba/team/BOS/roster")
    assert res.status_code == 200
    players = res.get_json()
    assert len(players) == 2

    star = next(p for p in players if p["id"] == "101")
    assert star["ppg"] == 26.8
    assert star["rpg"] == 8.4
    assert star["apg"] == 5.1
    assert star["fgPct"] == 48.2
    assert star["fg3Pct"] == 38.4
    assert star["ftPct"] == 85.0

    bench = next(p for p in players if p["id"] == "202")
    assert bench["ppg"] == 9.3
    assert bench["rpg"] == 2.4
    assert bench["apg"] == 3.8
    assert bench["fgPct"] == 44.1
    assert bench["fg3Pct"] == 39.2
    assert bench["ftPct"] == 81.0


def test_bff_team_roster_handles_grouped_items_and_fallback_without_caching_empty(client, monkeypatch):
    cache.store.pop("nba:team_roster_v2_LAL", None)
    cache.store.pop("nba:byathlete_stats_v1", None)

    class DummyResp:
        def __init__(self, payload):
            self._payload = payload

        def json(self):
            return self._payload

    # Case 1: Empty /roster response triggers ?enable=roster,stats fallback with grouped items
    def fake_get_fallback(url, *a, **kw):
        if "/teams/13/roster" in url:
            return DummyResp({"athletes": []})
        if "enable=roster,stats" in url:
            return DummyResp({
                "team": {
                    "athletes": [
                        {
                            "position": "guards",
                            "items": [
                                {
                                    "id": "999",
                                    "displayName": "Grouped Guard",
                                    "jersey": "1",
                                    "position": {"abbreviation": "PG"},
                                    "statistics": {
                                        "categories": [
                                            {
                                                "name": "general",
                                                "stats": [
                                                    {"name": "avgPoints", "value": 18.2},
                                                    {"name": "avgRebounds", "value": 4.1},
                                                    {"name": "avgAssists", "value": 6.7},
                                                    {"name": "fieldGoalPct", "value": 46.5},
                                                    {"name": "threePointFieldGoalPct", "value": 36.8},
                                                    {"name": "freeThrowPct", "value": 82.4},
                                                ],
                                            }
                                        ]
                                    },
                                }
                            ],
                        }
                    ]
                }
            })
        return DummyResp({})

    monkeypatch.setattr(espn_nba.session, "get", fake_get_fallback)
    res = client.get("/api/nba/team/LAL/roster")
    assert res.status_code == 200
    data = res.get_json()
    assert len(data) == 1
    assert data[0]["name"] == "Grouped Guard"
    assert data[0]["ppg"] == 18.2
    assert data[0]["apg"] == 6.7

    # Case 2: Empty roster result must NOT poison the cache
    cache.store.pop("nba:team_roster_v2_LAL", None)
    monkeypatch.setattr(espn_nba.session, "get", lambda *a, **kw: DummyResp({"athletes": []}))
    empty_res = client.get("/api/nba/team/LAL/roster")
    assert empty_res.status_code == 200
    assert empty_res.get_json() == []
    assert cache.get("nba:team_roster_v2_LAL") is None


def test_bff_team_info_falls_back_to_standings_cache_and_returns_503_without_cache(client, monkeypatch):
    cache.store.pop("nba:team_info_v2_NYK", None)
    cache.store.pop("nba:standings_raw_v1", None)
    cache.store.pop("nba:standings", None)

    def fail_get(*a, **kw):
        raise RuntimeError("ESPN standings unavailable")

    monkeypatch.setattr(espn_nba.session, "get", fail_get)

    # Without any standings cache or upstream response, return 503 (never 200 empty record)
    res_no_cache = client.get("/api/nba/team/NYK/info")
    assert res_no_cache.status_code == 503
    assert cache.get("nba:team_info_v2_NYK") is None

    # With nba:standings cached, fall back to cached standings when raw fetch fails
    cache.set(
        "nba:standings",
        {
            "Eastern": [
                {
                    "rank": 3,
                    "team": "New York Knicks",
                    "abbr": "NYK",
                    "wins": 42,
                    "losses": 24,
                    "pct": ".636",
                    "gb": "9.5",
                    "streak": "W2",
                    "last10": "7-3",
                }
            ],
            "Western": [],
        },
    )

    res_cached = client.get("/api/nba/team/NYK/info")
    assert res_cached.status_code == 200
    data = res_cached.get_json()
    assert data["abbr"] == "NYK"
    assert data["wins"] == 42
    assert data["losses"] == 24
    assert data["rank"] == 3
    assert data["streak"] == "W2"
    assert data["last10"] == "7-3"


def test_bff_team_roster_returns_503_when_upstream_and_fallback_fail(client, monkeypatch):
    cache.store.pop("nba:team_roster_v2_NYK", None)
    cache.store.pop("nba:byathlete_stats_v1", None)

    def fail_get(*a, **kw):
        raise RuntimeError("ESPN roster unavailable")

    monkeypatch.setattr(espn_nba.session, "get", fail_get)

    res = client.get("/api/nba/team/NYK/roster")
    assert res.status_code == 503
    assert cache.get("nba:team_roster_v2_NYK") is None
