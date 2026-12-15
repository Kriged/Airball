import datetime
import pytest

from backend.app import app
from backend.core.cache import cache
from backend.core.provider_client import ProviderUnavailableError
from backend.adapters import espn_nfl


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


class DummyResp:
    def __init__(self, payload):
        self._payload = payload

    def json(self):
        return self._payload


def _make_scoreboard_event(
    event_id,
    iso_date,
    home_abbr="KC",
    away_abbr="BUF",
    state="pre",
    completed=False,
    status_name="STATUS_SCHEDULED",
    detail="Sun 1:00 PM",
    home_score="0",
    away_score="0",
):
    return {
        "id": event_id,
        "date": iso_date,
        "status": {
            "displayClock": "00:00",
            "type": {
                "name": status_name,
                "state": state,
                "completed": completed,
                "detail": detail,
            },
        },
        "competitions": [
            {
                "date": iso_date,
                "venue": {"fullName": "Arrowhead Stadium"},
                "competitors": [
                    {
                        "homeAway": "home",
                        "score": home_score,
                        "team": {"id": "12", "name": "Chiefs", "abbreviation": home_abbr},
                    },
                    {
                        "homeAway": "away",
                        "score": away_score,
                        "team": {"id": "2", "name": "Bills", "abbreviation": away_abbr},
                    },
                ],
            }
        ],
    }


def test_map_game_status_variants():
    assert espn_nfl._map_game_status({"name": "STATUS_POSTPONED", "state": "post"}) == "POSTPONED"
    assert espn_nfl._map_game_status({"name": "STATUS_DELAYED", "state": "in"}) == "DELAYED"
    assert espn_nfl._map_game_status({"completed": True, "state": "post"}) == "FINAL"
    assert espn_nfl._map_game_status({"name": "STATUS_FINAL"}) == "FINAL"
    assert espn_nfl._map_game_status({"state": "in", "completed": False, "name": "STATUS_FINAL"}) == "LIVE"
    assert espn_nfl._map_game_status({"state": "in", "name": "STATUS_HALFTIME"}) == "LIVE"
    assert espn_nfl._map_game_status({"state": "pre", "name": "STATUS_SCHEDULED"}) == "UPCOMING"


def test_nfl_date_cache_partition_ttls_and_keys(client, monkeypatch):
    import zoneinfo

    tz = zoneinfo.ZoneInfo("America/New_York")
    today = datetime.datetime.now(tz).date()
    past_date = (today - datetime.timedelta(days=3)).strftime("%Y-%m-%d")
    today_date = today.strftime("%Y-%m-%d")
    upcoming_date = (today + datetime.timedelta(days=3)).strftime("%Y-%m-%d")

    default_policy = espn_nfl._resolve_nfl_date_cache_policy()
    date_only_policy = espn_nfl._resolve_nfl_date_cache_policy(past_date, None)
    past_policy = espn_nfl._resolve_nfl_date_cache_policy(past_date, "America/New_York")
    today_policy = espn_nfl._resolve_nfl_date_cache_policy(today_date, "America/New_York")
    upcoming_policy = espn_nfl._resolve_nfl_date_cache_policy(upcoming_date, "America/New_York")

    assert default_policy["cache_key"] == "nfl:today_games_v2"
    assert date_only_policy["cache_key"] == f"nfl:games_by_date_{past_date}"
    assert past_policy["cache_key"] == f"nfl:games_{past_date}_America/New_York"

    assert past_policy["bucket"] == "past"
    assert past_policy["ttl_resolver"]([{"status": "FINAL"}]) == (21600, 86400)
    assert past_policy["ttl_resolver"]([{"status": "LIVE"}]) == (30, 300)
    assert past_policy["ttl_resolver"]([]) == (3600, 86400)

    assert today_policy["bucket"] == "today"
    assert today_policy["ttl_resolver"]([{"status": "LIVE"}]) == (20, 300)

    assert upcoming_policy["bucket"] == "upcoming"
    assert upcoming_policy["ttl_resolver"]([{"status": "UPCOMING"}]) == (600, 3600)

    monkeypatch.setattr(
        espn_nfl,
        "compute_nfl_today_games",
        lambda *a, **kw: [{"id": "nfl-g1", "status": "FINAL"}],
    )
    cache.store.pop(past_policy["cache_key"], None)
    cache.store.pop(upcoming_policy["cache_key"], None)

    res_past = client.get(f"/api/nfl/games/today?date={past_date}&tz=America/New_York")
    assert res_past.status_code == 200
    assert "s-maxage=1800" in res_past.headers["Cache-Control"]

    res_up = client.get(f"/api/nfl/games/today?date={upcoming_date}&tz=America/New_York")
    assert res_up.status_code == 200
    assert "s-maxage=300" in res_up.headers["Cache-Control"]


def test_nfl_today_games_timezone_crossing_and_dedup(client, monkeypatch):
    # Target 2026-10-05 in Asia/Tokyo (+09:00):
    # 2026-10-05 00:00 JST = 2026-10-04 11:00 EDT (US date 20261004)
    # 2026-10-05 23:59 JST = 2026-10-05 10:59 EDT (US date 20261005)
    target_date = "2026-10-05"
    tz_name = "Asia/Tokyo"
    policy = espn_nfl._resolve_nfl_date_cache_policy(target_date, tz_name)
    cache.store.pop(policy["cache_key"], None)

    requested_urls = []
    ev_in_day = _make_scoreboard_event(
        "g-tokyo-1",
        "2026-10-04T17:00:00Z",  # 2026-10-05 02:00 JST
        state="post",
        completed=True,
        status_name="STATUS_FINAL",
    )
    ev_wrong_day = _make_scoreboard_event(
        "g-tokyo-skip",
        "2026-10-04T13:00:00Z",  # 2026-10-04 22:00 JST (not 2026-10-05)
        state="post",
        completed=True,
        status_name="STATUS_FINAL",
    )

    def fake_get(url, *a, **kw):
        requested_urls.append(url)
        if "dates=20261004" in url:
            return DummyResp({"events": [ev_in_day, ev_wrong_day]})
        if "dates=20261005" in url:
            # Duplicate event returned on overlapping date should be deduplicated
            return DummyResp({"events": [ev_in_day]})
        return DummyResp({"events": []})

    monkeypatch.setattr(espn_nfl.session, "get", fake_get)

    res = client.get(f"/api/nfl/games/today?date={target_date}&tz={tz_name}")
    assert res.status_code == 200
    games = res.get_json()
    assert [g["id"] for g in games] == ["g-tokyo-1"]
    assert any("dates=20261004" in u for u in requested_urls)
    assert any("dates=20261005" in u for u in requested_urls)


def test_nfl_today_games_error_contracts(client, monkeypatch):
    cache.store.pop("nfl:today_games_v2", None)
    cache.store.pop("nfl:games_by_date_2026-10-05", None)
    cache.store.pop("nfl:games_2026-10-05_America/New_York", None)

    def fail_get(*a, **kw):
        raise RuntimeError("ESPN unavailable")

    monkeypatch.setattr(espn_nfl.session, "get", fail_get)

    # Without date/tz params, preserves 500 contract expected by proxy failure tests
    res_default = client.get("/api/nfl/games/today")
    assert res_default.status_code == 500
    assert res_default.get_json() == {"error": "Failed to fetch NFL games", "games": []}

    # With ?date=, raises ProviderUnavailableError -> 503 with Retry-After: 30
    res_dated = client.get("/api/nfl/games/today?date=2026-10-05")
    assert res_dated.status_code == 503
    assert res_dated.headers.get("Retry-After") == "30"
    assert res_dated.get_json() == {
        "error": "NFL scoreboard temporarily unavailable",
        "temporary_unavailable": True,
        "games": [],
    }

    # With ?date=&tz=, raises ProviderUnavailableError -> 503 with Retry-After: 30
    res_tz = client.get("/api/nfl/games/today?date=2026-10-05&tz=America/New_York")
    assert res_tz.status_code == 503
    assert res_tz.headers.get("Retry-After") == "30"
    assert res_tz.get_json()["temporary_unavailable"] is True

    # 0-arg compute_nfl_today_games remains callable for backend_runner/prewarm
    monkeypatch.setattr(espn_nfl.session, "get", lambda *a, **kw: DummyResp({"events": []}))
    assert espn_nfl.compute_nfl_today_games() == []


def test_extract_nfl_team_season_averages_totals_and_averages():
    avg_stats = [
        {"name": "avgPointsFor", "value": 28.4},
        {"name": "avgPointsAgainst", "value": 20.1},
        {"name": "differential", "value": 8.3},
    ]
    assert espn_nfl._extract_nfl_team_season_averages(avg_stats, wins=10, losses=4) == {
        "ppg": 28.4,
        "oppPpg": 20.1,
        "diff": 8.3,
    }

    total_stats = [
        {"name": "pointsFor", "displayValue": "425"},
        {"name": "pointsAgainst", "displayValue": "289"},
        {"name": "pointDifferential", "displayValue": "136"},
    ]
    assert espn_nfl._extract_nfl_team_season_averages(total_stats, wins=12, losses=4, ties=1) == {
        "ppg": 25.0,
        "oppPpg": 17.0,
        "diff": 8.0,
    }


def test_compute_nfl_standings_caches_raw_and_includes_diff(client, monkeypatch):
    cache.store.pop("nfl:standings", None)
    cache.store.pop("nfl:standings_raw_v1", None)

    standings_payload = {
        "children": [
            {
                "name": "American Football Conference",
                "abbreviation": "AFC",
                "children": [
                    {
                        "name": "AFC West",
                        "standings": {
                            "entries": [
                                {
                                    "team": {"abbreviation": "KC", "displayName": "Kansas City Chiefs"},
                                    "stats": [
                                        {"name": "wins", "displayValue": "14"},
                                        {"name": "losses", "displayValue": "2"},
                                        {"name": "ties", "displayValue": "0"},
                                        {"name": "winPercent", "displayValue": ".875"},
                                        {"name": "pointsFor", "displayValue": "400"},
                                        {"name": "pointsAgainst", "displayValue": "240"},
                                        {"name": "streak", "displayValue": "W5"},
                                        {"type": "playoffseed", "value": 1},
                                    ],
                                }
                            ]
                        },
                    }
                ],
            },
            {
                "name": "National Football Conference",
                "abbreviation": "NFC",
                "standings": {
                    "entries": [
                        {
                            "team": {"abbreviation": "WSH", "displayName": "Washington Commanders"},
                            "stats": [
                                {"name": "wins", "displayValue": "11"},
                                {"name": "losses", "displayValue": "5"},
                                {"name": "ties", "displayValue": "0"},
                                {"name": "winPercent", "displayValue": ".688"},
                                {"name": "avgPointsFor", "value": 28.5},
                                {"name": "avgPointsAgainst", "value": 22.5},
                                {"name": "differential", "value": 6.0},
                                {"name": "pointsFor", "displayValue": "456"},
                                {"name": "pointsAgainst", "displayValue": "360"},
                                {"name": "streak", "displayValue": "W3"},
                                {"type": "playoffseed", "value": 6},
                            ],
                        }
                    ]
                },
            },
        ]
    }

    monkeypatch.setattr(espn_nfl.session, "get", lambda *a, **kw: DummyResp(standings_payload))
    res = client.get("/api/nfl/standings")
    assert res.status_code == 200
    data = res.get_json()

    assert cache.get("nfl:standings_raw_v1") == standings_payload
    kc = data["AFC"][0]
    assert kc["abbr"] == "KC"
    assert kc["division"] == "AFC West"
    assert kc["ppg"] == 25.0
    assert kc["oppPpg"] == 15.0
    assert kc["diff"] == 10.0
    assert kc["pf"] == "400"
    assert kc["pa"] == "240"

    wsh = data["NFC"][0]
    assert wsh["abbr"] == "WSH"
    assert wsh["diff"] == 6.0


def test_bff_nfl_team_info_standings_and_was_alias(client, monkeypatch):
    cache.store.pop("nfl:team_info_v2_WSH", None)
    cache.store.pop("nfl:standings_raw_v1", None)
    cache.store.pop("nfl:standings", None)

    standings_payload = {
        "children": [
            {
                "name": "National Football Conference",
                "abbreviation": "NFC",
                "children": [
                    {
                        "name": "NFC East",
                        "standings": {
                            "entries": [
                                {
                                    "team": {"abbreviation": "WAS", "displayName": "Washington Commanders"},
                                    "stats": [
                                        {"name": "wins", "displayValue": "12"},
                                        {"name": "losses", "displayValue": "5"},
                                        {"name": "ties", "displayValue": "0"},
                                        {"name": "winPercent", "displayValue": ".706"},
                                        {"name": "pointsFor", "displayValue": "485"},
                                        {"name": "pointsAgainst", "displayValue": "391"},
                                        {"name": "streak", "displayValue": "W5"},
                                        {"type": "playoffseed", "value": 6},
                                        {"name": "avgPointsFor", "value": 28.5},
                                        {"name": "avgPointsAgainst", "value": 23.0},
                                        {"name": "differential", "value": 5.5},
                                    ],
                                }
                            ]
                        },
                    }
                ],
            }
        ]
    }
    monkeypatch.setattr(espn_nfl.session, "get", lambda *a, **kw: DummyResp(standings_payload))

    res = client.get("/api/nfl/team/WAS/info")
    assert res.status_code == 200
    data = res.get_json()
    assert data["abbr"] == "WSH"
    assert data["name"] == "Washington Commanders"
    assert data["color"] == "#773141"
    assert data["conference"] == "NFC"
    assert data["division"] == "NFC East"
    assert data["rank"] == 6
    assert data["wins"] == 12
    assert data["losses"] == 5
    assert data["ties"] == 0
    assert data["ppg"] == 28.5
    assert data["oppPpg"] == 23.0
    assert data["diff"] == 5.5


def test_bff_nfl_team_info_fallbacks_and_503_without_wins(client, monkeypatch):
    cache.store.pop("nfl:team_info_v2_KC", None)
    cache.store.pop("nfl:standings_raw_v1", None)
    cache.store.pop("nfl:standings", None)

    monkeypatch.setattr(espn_nfl.session, "get", lambda *a, **kw: (_ for _ in ()).throw(RuntimeError("down")))

    # Without cache or upstream response -> 503 and never cached
    res_503 = client.get("/api/nfl/team/KC/info")
    assert res_503.status_code == 503
    assert cache.get("nfl:team_info_v2_KC") is None

    # Fallback 1: nfl:standings cache
    cache.set(
        "nfl:standings",
        {
            "AFC": [
                {
                    "rank": 1,
                    "team": "Kansas City Chiefs",
                    "abbr": "KC",
                    "division": "AFC West",
                    "wins": 14,
                    "losses": 2,
                    "ties": 0,
                    "pct": ".875",
                    "streak": "W4",
                    "pf": "410",
                    "pa": "290",
                    "ppg": 25.6,
                    "oppPpg": 18.1,
                    "diff": 7.5,
                }
            ],
            "NFC": [],
        },
    )
    res_cached = client.get("/api/nfl/team/KC/info")
    assert res_cached.status_code == 200
    assert res_cached.get_json()["wins"] == 14
    assert res_cached.get_json()["ppg"] == 25.6

    # Fallback 2: /teams/{team_id} endpoint when standings fail and no standings cache
    cache.store.pop("nfl:team_info_v2_KC", None)
    cache.store.pop("nfl:standings", None)
    team_profile = {
        "team": {
            "record": {
                "items": [
                    {
                        "stats": [
                            {"name": "wins", "value": 10},
                            {"name": "losses", "value": 6},
                            {"name": "ties", "value": 1},
                            {"name": "avgPointsFor", "value": 24.5},
                            {"name": "avgPointsAgainst", "value": 19.5},
                        ]
                    }
                ]
            }
        }
    }

    def fake_get_profile(url, *a, **kw):
        if "/standings" in url:
            raise RuntimeError("standings down")
        if "/teams/12" in url:
            return DummyResp(team_profile)
        return DummyResp({})

    monkeypatch.setattr(espn_nfl.session, "get", fake_get_profile)
    res_profile = client.get("/api/nfl/team/KC/info")
    assert res_profile.status_code == 200
    profile_data = res_profile.get_json()
    assert profile_data["wins"] == 10
    assert profile_data["losses"] == 6
    assert profile_data["ties"] == 1
    assert profile_data["ppg"] == 24.5
    assert profile_data["oppPpg"] == 19.5
    assert profile_data["diff"] == 5.0


def test_bff_nfl_team_schedule_status_sort_alias_and_503(client, monkeypatch):
    cache.store.pop("nfl:team_sched_WSH", None)

    schedule_payload = {
        "events": [
            {
                "id": "s1",
                "date": "2026-09-13T17:00:00Z",
                "competitions": [
                    {
                        "date": "2026-09-13T17:00:00Z",
                        "venue": {"fullName": "Northwest Stadium"},
                        "status": {"type": {"state": "post", "completed": True, "name": "STATUS_FINAL"}},
                        "competitors": [
                            {"homeAway": "home", "score": {"value": 27}, "team": {"abbreviation": "WAS", "shortDisplayName": "Commanders"}},
                            {"homeAway": "away", "score": {"value": 20}, "team": {"abbreviation": "NYG", "shortDisplayName": "Giants"}},
                        ],
                    }
                ],
            },
            {
                "id": "s2",
                "date": "2026-10-18T17:00:00Z",
                "competitions": [
                    {
                        "date": "2026-10-18T17:00:00Z",
                        "venue": {"fullName": "AT&T Stadium"},
                        "status": {"type": {"state": "pre", "completed": False, "name": "STATUS_POSTPONED"}},
                        "competitors": [
                            {"homeAway": "home", "team": {"abbreviation": "DAL", "shortDisplayName": "Cowboys"}},
                            {"homeAway": "away", "team": {"abbreviation": "WSH", "shortDisplayName": "Commanders"}},
                        ],
                    }
                ],
            },
        ]
    }
    monkeypatch.setattr(espn_nfl.session, "get", lambda *a, **kw: DummyResp(schedule_payload))

    res = client.get("/api/nfl/team/WAS/schedule")
    assert res.status_code == 200
    games = res.get_json()
    assert [g["id"] for g in games] == ["s2", "s1"]
    assert games[0]["status"] == "POSTPONED"
    assert games[1]["status"] == "FINAL"
    assert games[1]["result"] == "W"

    # Failure returns 503 and does not cache
    cache.store.pop("nfl:team_sched_WSH", None)
    monkeypatch.setattr(espn_nfl.session, "get", lambda *a, **kw: (_ for _ in ()).throw(RuntimeError("sched down")))
    res_err = client.get("/api/nfl/team/WAS/schedule")
    assert res_err.status_code == 503
    assert cache.get("nfl:team_sched_WSH") is None


def test_bff_nfl_team_roster_grouped_fallback_and_no_empty_cache(client, monkeypatch):
    cache.store.pop("nfl:team_roster_v2_WSH", None)

    # Case 1: Empty /roster triggers ?enable=roster,stats fallback with grouped units
    def fake_get_grouped(url, *a, **kw):
        if "/teams/28/roster" in url:
            return DummyResp({"athletes": []})
        if "/teams/28?enable=roster,stats" in url:
            return DummyResp({
                "team": {
                    "athletes": [
                        {
                            "position": "offense",
                            "items": [
                                {
                                    "id": "4432577",
                                    "displayName": "Jayden Daniels",
                                    "jersey": "5",
                                    "position": {"abbreviation": "QB"},
                                    "displayHeight": "6' 4\"",
                                    "displayWeight": "210 lbs",
                                    "age": 25,
                                    "experience": {"years": 3},
                                    "college": {"name": "LSU"},
                                    "status": {"name": "Active"},
                                }
                            ],
                        }
                    ]
                }
            })
        return DummyResp({})

    monkeypatch.setattr(espn_nfl.session, "get", fake_get_grouped)
    res = client.get("/api/nfl/team/WAS/roster")
    assert res.status_code == 200
    players = res.get_json()
    assert len(players) == 1
    assert players[0] == {
        "id": "4432577",
        "name": "Jayden Daniels",
        "number": "5",
        "pos": "QB",
        "height": "6' 4\"",
        "weight": "210 lbs",
        "age": 25,
        "experience": 3,
        "college": "LSU",
        "status": "Active",
    }

    # Case 2: Empty roster must NOT poison cache
    cache.store.pop("nfl:team_roster_v2_WSH", None)
    monkeypatch.setattr(espn_nfl.session, "get", lambda *a, **kw: DummyResp({"athletes": []}))
    res_empty = client.get("/api/nfl/team/WSH/roster")
    assert res_empty.status_code == 200
    assert res_empty.get_json() == []
    assert cache.get("nfl:team_roster_v2_WSH") is None

    # Case 3: Upstream failure returns 503
    monkeypatch.setattr(espn_nfl.session, "get", lambda *a, **kw: (_ for _ in ()).throw(RuntimeError("roster down")))
    res_503 = client.get("/api/nfl/team/WSH/roster")
    assert res_503.status_code == 503
    assert cache.get("nfl:team_roster_v2_WSH") is None


def test_fetch_scoreboard_window_uses_calendar_weeks_without_dates_param(monkeypatch):
    now_utc = datetime.datetime.now(datetime.timezone.utc)

    def _iso(days_offset):
        return (now_utc + datetime.timedelta(days=days_offset)).strftime("%Y-%m-%dT17:00Z")

    calendar = [
        {
            "label": "Regular Season",
            "value": "2",
            "entries": [
                {"label": "Week 12", "value": "12", "startDate": _iso(-35), "endDate": _iso(-29)},
                {"label": "Week 14", "value": "14", "startDate": _iso(-14), "endDate": _iso(-8)},
                {"label": "Week 15", "value": "15", "startDate": _iso(-7), "endDate": _iso(-1)},
                {"label": "Week 16", "value": "16", "startDate": _iso(0), "endDate": _iso(6)},
                {"label": "Week 17", "value": "17", "startDate": _iso(7), "endDate": _iso(13)},
                {"label": "Week 18", "value": "18", "startDate": _iso(14), "endDate": _iso(20)},
            ],
        },
        {
            "label": "Postseason",
            "value": "3",
            "entries": [
                {"label": "Wild Card", "value": "1", "startDate": _iso(21), "endDate": _iso(27)},
                {"label": "Super Bowl", "value": "4", "startDate": _iso(49), "endDate": _iso(55)},
            ],
        },
    ]

    past_ev = _make_scoreboard_event("wk14-g1", _iso(-10), state="post", completed=True, status_name="STATUS_FINAL", detail="Final", home_score="24", away_score="17")
    curr_ev_live = _make_scoreboard_event("wk16-g1", _iso(0), state="in", completed=False, status_name="STATUS_IN_PROGRESS", detail="Q2 05:00", home_score="14", away_score="10")
    wk15_ev = _make_scoreboard_event("wk15-g1", _iso(-3), state="post", completed=True, status_name="STATUS_FINAL", detail="Final", home_score="31", away_score="20")
    wk17_ev = _make_scoreboard_event("wk17-g1", _iso(10), state="pre", completed=False, status_name="STATUS_SCHEDULED", detail="Sun 1:00 PM")
    wc_ev = _make_scoreboard_event("post1-g1", _iso(23), state="pre", completed=False, status_name="STATUS_SCHEDULED", detail="Sat 4:30 PM")

    requested_urls = []

    def fake_get(url, *a, **kw):
        requested_urls.append(url)
        if "dates=" in url:
            raise AssertionError(f"Unexpected ?dates= fallback when calendar is present: {url}")
        if "seasontype=2&week=14" in url:
            return DummyResp({"events": [past_ev]})
        if "seasontype=2&week=15" in url:
            return DummyResp({"events": [wk15_ev]})
        if "seasontype=2&week=17" in url:
            return DummyResp({"events": [wk17_ev]})
        if "seasontype=2&week=18" in url:
            return DummyResp({"events": []})
        if "seasontype=3&week=1" in url:
            return DummyResp({"events": [wc_ev]})
        if url.endswith("/scoreboard"):
            return DummyResp({
                "season": {"type": 2, "year": now_utc.year},
                "week": {"number": 16},
                "leagues": [{"calendar": calendar}],
                "events": [curr_ev_live],
            })
        return DummyResp({"events": []})

    monkeypatch.setattr(espn_nfl.session, "get", fake_get)

    games = espn_nfl._fetch_scoreboard_window(15, 25)
    ids = {g["id"] for g in games}
    assert ids == {"wk14-g1", "wk15-g1", "wk16-g1", "wk17-g1", "post1-g1"}

    assert not any("dates=" in u for u in requested_urls)
    assert any("seasontype=2&week=14" in u for u in requested_urls)
    assert any("seasontype=2&week=15" in u for u in requested_urls)
    # Current week (seasontype=2, week=16) is already in /scoreboard and should not be re-fetched
    assert not any("seasontype=2&week=16" in u for u in requested_urls)
    assert any("seasontype=2&week=17" in u for u in requested_urls)
    assert any("seasontype=3&week=1" in u for u in requested_urls)
    # Out-of-window weeks must not be fetched
    assert not any("seasontype=2&week=12" in u for u in requested_urls)
    assert not any("seasontype=3&week=4" in u for u in requested_urls)


def test_nfl_games_and_matchcenter_never_cache_empty_responses(client, monkeypatch):
    from flask import Flask

    cache.store.pop("nfl:games_list_v2", None)
    cache.store.pop("nfl:matchcenter_v2", None)

    monkeypatch.setattr(espn_nfl.session, "get", lambda *a, **kw: DummyResp({"events": []}))

    # Empty responses must not poison cache for /api/nfl/games or /api/nfl/games/matchcenter
    res_games_empty = client.get("/api/nfl/games")
    assert res_games_empty.status_code == 200
    assert res_games_empty.get_json() == []
    assert cache.get("nfl:games_list_v2") is None

    res_mc_empty = client.get("/api/nfl/games/matchcenter")
    assert res_mc_empty.status_code == 200
    assert res_mc_empty.get_json() == {"recent": [], "upcoming": [], "live": [], "games": []}
    assert cache.get("nfl:matchcenter_v2") is None

    # Prewarm must also skip caching empty matchcenter / games_list payloads
    tmp_app = Flask(__name__)
    prewarm_nfl = espn_nfl.register_routes(tmp_app, cache)
    prewarm_nfl()
    assert cache.get("nfl:games_list_v2") is None
    assert cache.get("nfl:matchcenter_v2") is None

    # Subsequent request when upstream has games must fetch fresh data immediately
    now_iso = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT17:00Z")
    live_ev = _make_scoreboard_event("fresh-1", now_iso, state="in", completed=False, status_name="STATUS_IN_PROGRESS", detail="Q1 10:00", home_score="7", away_score="3")
    monkeypatch.setattr(espn_nfl.session, "get", lambda *a, **kw: DummyResp({"events": [live_ev]}))

    res_games_full = client.get("/api/nfl/games")
    assert res_games_full.status_code == 200
    assert [g["id"] for g in res_games_full.get_json()] == ["fresh-1"]

    res_mc_full = client.get("/api/nfl/games/matchcenter")
    assert res_mc_full.status_code == 200
    mc_data = res_mc_full.get_json()
    assert [g["id"] for g in mc_data["live"]] == ["fresh-1"]
    assert [g["id"] for g in mc_data["recent"]] == ["fresh-1"]
