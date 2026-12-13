"""
Unit and route tests for ESPN NFL Match Center enhancements.
"""
import json
from pathlib import Path
import pytest

from backend.app import app
from backend.core.cache import cache
from backend.adapters import espn_nfl


FIXTURE_DIR = Path(__file__).parent / "fixtures" / "raw"


@pytest.fixture
def client():
    app.config["TESTING"] = True
    with app.test_client() as c:
        yield c


class DummyResp:
    def __init__(self, payload):
        self._payload = payload

    def json(self):
        return self._payload


def _make_event(
    event_id,
    date,
    home_abbr,
    away_abbr,
    state="post",
    completed=True,
    detail="Final",
    home_score="27",
    away_score="24",
    home_ls=None,
    away_ls=None,
    home_rec="3-1",
    away_rec="2-2",
    broadcast="CBS",
    week=5,
    situation=None,
    clock="00:00",
):
    comp = {
        "date": date,
        "venue": {"fullName": "Arrowhead Stadium"},
        "broadcast": broadcast,
        "competitors": [
            {
                "homeAway": "home",
                "score": home_score,
                "team": {"id": "12", "name": "HomeTeam", "abbreviation": home_abbr, "logo": f"https://example.com/{home_abbr}.png"},
                "records": [{"type": "total", "name": "overall", "summary": home_rec}],
                "linescores": home_ls if home_ls is not None else [],
            },
            {
                "homeAway": "away",
                "score": away_score,
                "team": {"id": "2", "name": "AwayTeam", "abbreviation": away_abbr, "logo": f"https://example.com/{away_abbr}.png"},
                "records": [{"type": "total", "name": "overall", "summary": away_rec}],
                "linescores": away_ls if away_ls is not None else [],
            },
        ],
    }
    if situation is not None:
        comp["situation"] = situation
    return {
        "id": event_id,
        "date": date,
        "week": {"number": week},
        "status": {"displayClock": clock, "type": {"state": state, "completed": completed, "detail": detail}},
        "competitions": [comp],
    }


def test_nfl_today_games_enriched_fields_and_fixture(client, monkeypatch):
    cache.store.pop("nfl:today_games_v2", None)
    fixture_data = json.loads((FIXTURE_DIR / "nfl_scoreboard.json").read_text(encoding="utf-8"))

    # Add a live event with OT and situation + WAS conference check
    live_ev = _make_event(
        "999001",
        "2026-10-05T00:20Z",
        "WAS",
        "KC",
        state="in",
        completed=False,
        detail="4:12 - OT",
        home_score="30",
        away_score="27",
        home_ls=[
            {"period": 1, "value": 7},
            {"period": 2, "value": 10},
            {"period": 3, "value": 3},
            {"period": 4, "value": 7},
            {"period": 5, "value": 3},
        ],
        away_ls=[
            {"period": 1, "value": 14},
            {"period": 2, "value": 3},
            {"period": 3, "value": 7},
            {"period": 4, "value": 3},
            {"period": 5, "value": 0},
        ],
        situation={"downDistanceText": "2nd & 6 at KC 18", "possessionText": "WAS 18", "isRedZone": True, "possession": "28"},
        clock="4:12",
    )
    payload = {"events": [live_ev] + fixture_data["events"][:3]}
    monkeypatch.setattr(espn_nfl.session, "get", lambda *a, **kw: DummyResp(payload))

    res = client.get("/api/nfl/games/today")
    assert res.status_code == 200
    games = res.get_json()
    assert len(games) == 4

    live_game = games[0]
    assert live_game["status"] == "LIVE"
    assert live_game["homeConference"] == "NFC"
    assert live_game["awayConference"] == "AFC"
    assert live_game["homeQuarters"] == [7, 10, 3, 7]
    assert live_game["homeOvertime"] == 3
    assert live_game["awayQuarters"] == [14, 3, 7, 3]
    assert live_game["awayOvertime"] == 0
    assert live_game["homeRecord"] == "3-1"
    assert live_game["awayRecord"] == "2-2"
    assert live_game["broadcast"] == "CBS"
    assert live_game["week"] == 5
    assert live_game["situation"] == {
        "downDistanceText": "2nd & 6 at KC 18",
        "possessionText": "WAS 18",
        "isRedZone": True,
        "possession": "28",
    }

    # Final event from fixture (CLE vs PIT)
    cle_game = games[1]
    assert cle_game["homeAbbr"] == "CLE"
    assert cle_game["homeConference"] == "AFC"
    assert cle_game["awayConference"] == "AFC"
    assert cle_game["homeQuarters"] == [0, 21, 0, 6]
    assert cle_game["homeRecord"] == "3-1"
    assert cle_game["awayRecord"] == "2-2"
    assert cle_game["situation"] is None

    # Upcoming event from fixture has empty linescores -> []
    upcoming_game = games[2]
    assert upcoming_game["status"] == "UPCOMING"
    assert upcoming_game["homeQuarters"] == []
    assert upcoming_game["awayQuarters"] == []
    assert upcoming_game["homeOvertime"] == 0


def test_nfl_matchcenter_categorizes_deduplicates_and_sorts(client, monkeypatch):
    cache.store.pop("nfl:matchcenter_v2", None)

    range_events = [
        _make_event("g-final-old", "2026-09-20T17:00Z", "BUF", "MIA", state="post", completed=True),
        _make_event("g-final-new", "2026-09-28T00:20Z", "DAL", "PHI", state="post", completed=True),
        _make_event("g-dup-live", "2026-10-04T17:00Z", "KC", "LAC", state="pre", completed=False, home_score="0", away_score="0"),
        _make_event("g-up-later", "2026-10-12T20:15Z", "SF", "SEA", state="pre", completed=False, home_score="0", away_score="0"),
        _make_event("g-up-soon", "2026-10-08T00:15Z", "BAL", "CIN", state="pre", completed=False, home_score="0", away_score="0"),
    ]
    current_events = [
        _make_event("g-dup-live", "2026-10-04T17:00Z", "KC", "LAC", state="in", completed=False, detail="Q3 08:11", home_score="21", away_score="17", clock="08:11"),
    ]

    def fake_get(url, **kwargs):
        if "dates=" in url:
            return DummyResp({"events": range_events})
        return DummyResp({"events": current_events})

    monkeypatch.setattr(espn_nfl.session, "get", fake_get)

    res = client.get("/api/nfl/games/matchcenter")
    assert res.status_code == 200
    data = res.get_json()

    assert [g["id"] for g in data["live"]] == ["g-dup-live"]
    # Current scoreboard version should win deduplication
    assert data["live"][0]["homeScore"] == 21
    assert data["live"][0]["status"] == "LIVE"

    # Recent: LIVE first, then FINAL sorted descending by isoDate
    assert [g["id"] for g in data["recent"]] == ["g-dup-live", "g-final-new", "g-final-old"]

    # Upcoming: sorted ascending by isoDate (soonest first)
    assert [g["id"] for g in data["upcoming"]] == ["g-up-soon", "g-up-later"]

    # All deduplicated games
    assert len(data["games"]) == 5


def test_nfl_matchcenter_graceful_partial_failure(client, monkeypatch):
    cache.store.pop("nfl:matchcenter_v2", None)
    current_events = [_make_event("g-live-1", "2026-10-04T17:00Z", "GB", "DET", state="in", completed=False, home_score="14", away_score="10")]

    def fake_get(url, **kwargs):
        if "dates=" in url:
            raise ConnectionError("Range timeout")
        return DummyResp({"events": current_events})

    monkeypatch.setattr(espn_nfl.session, "get", fake_get)
    res = client.get("/api/nfl/games/matchcenter")
    assert res.status_code == 200
    data = res.get_json()
    assert len(data["live"]) == 1
    assert data["live"][0]["id"] == "g-live-1"


def test_nfl_games_list_merges_and_deduplicates(client, monkeypatch):
    cache.store.pop("nfl:games_list_v2", None)
    range_events = [
        _make_event("g1", "2026-10-01T00:15Z", "NE", "NYJ", state="post", completed=True),
        _make_event("g2", "2026-10-10T17:00Z", "MIN", "CHI", state="pre", completed=False),
    ]
    current_events = [
        _make_event("g2", "2026-10-10T17:00Z", "MIN", "CHI", state="in", completed=False, home_score="10", away_score="7"),
    ]

    def fake_get(url, **kwargs):
        if "dates=" in url:
            return DummyResp({"events": range_events})
        return DummyResp({"events": current_events})

    monkeypatch.setattr(espn_nfl.session, "get", fake_get)
    res = client.get("/api/nfl/games")
    assert res.status_code == 200
    games = res.get_json()
    assert [g["id"] for g in games] == ["g2", "g1"]
    assert games[0]["status"] == "LIVE"
    assert games[0]["homeScore"] == 10


def test_nfl_single_game_parses_rich_summary(client, monkeypatch):
    cache.store.pop("nfl:game_detail_v2_401872999", None)

    summary_payload = {
        "header": {
            "competitions": [
                {
                    "date": "2026-10-04T20:25Z",
                    "venue": {"fullName": "GEHA Field at Arrowhead Stadium"},
                    "broadcasts": [{"names": ["FOX"]}],
                    "status": {"displayClock": "00:00", "type": {"state": "post", "completed": True, "detail": "Final"}},
                    "competitors": [
                        {
                            "homeAway": "home",
                            "score": "31",
                            "records": [{"type": "total", "summary": "4-0"}],
                            "linescores": [{"displayValue": "7"}, {"displayValue": "14"}, {"displayValue": "3"}, {"displayValue": "7"}],
                            "team": {"id": "12", "abbreviation": "KC", "displayName": "Kansas City Chiefs", "logo": "https://example.com/kc.png"},
                        },
                        {
                            "homeAway": "away",
                            "score": "24",
                            "records": [{"type": "total", "summary": "3-1"}],
                            "linescores": [{"displayValue": "3"}, {"displayValue": "7"}, {"displayValue": "7"}, {"displayValue": "7"}],
                            "team": {"id": "2", "abbreviation": "BUF", "displayName": "Buffalo Bills", "logo": "https://example.com/buf.png"},
                        },
                    ],
                }
            ]
        },
        "scoringPlays": [
            {
                "period": {"number": 1},
                "clock": {"displayValue": "09:15"},
                "team": {"abbreviation": "KC"},
                "text": "T. Kelce 12 yd pass from P. Mahomes",
                "awayScore": 0,
                "homeScore": 7,
            }
        ],
        "drives": {
            "previous": [
                {
                    "id": "d1",
                    "team": {"abbreviation": "KC"},
                    "description": "9 plays, 75 yards, 5:45",
                    "yards": 75,
                    "plays": [{"id": "p1"}, {"id": "p2"}],
                    "timeElapsed": {"displayValue": "5:45"},
                    "result": "Touchdown",
                    "isScore": True,
                }
            ],
            "current": {
                "id": "d2",
                "team": {"abbreviation": "BUF"},
                "description": "4 plays, 22 yards",
                "yards": 22,
                "start": {"yardLine": 25},
                "end": {"yardLine": 47},
                "plays": [{"id": "p3"}],
                "timeElapsed": {"displayValue": "1:30"},
                "result": "End of Game",
                "isScore": False,
            },
        },
        "boxscore": {
            "teams": [
                {
                    "team": {"id": "12", "abbreviation": "KC"},
                    "homeAway": "home",
                    "statistics": [
                        {"name": "totalYards", "displayValue": "412"},
                        {"name": "netPassingYards", "displayValue": "298"},
                        {"name": "rushingYards", "displayValue": "114"},
                        {"name": "yardsPerPlay", "displayValue": "6.4"},
                        {"name": "firstDowns", "displayValue": "24"},
                        {"name": "completionAttempts", "displayValue": "25/34"},
                        {"name": "thirdDownEff", "displayValue": "7-12"},
                        {"name": "fourthDownEff", "displayValue": "1-1"},
                        {"name": "redZoneAttempts", "displayValue": "3-4"},
                        {"name": "turnovers", "displayValue": "1"},
                        {"name": "sacksYardsLost", "displayValue": "2-14"},
                        {"name": "totalPenaltiesYards", "displayValue": "5-45"},
                        {"name": "possessionTime", "displayValue": "32:10"},
                    ],
                },
                {
                    "team": {"id": "2", "abbreviation": "BUF"},
                    "homeAway": "away",
                    "statistics": [
                        {"name": "totalYards", "displayValue": "355"},
                        {"name": "netPassingYards", "displayValue": "265"},
                        {"name": "rushingYards", "displayValue": "90"},
                        {"name": "turnovers", "displayValue": "2"},
                        {"name": "possessionTime", "displayValue": "27:50"},
                    ],
                },
            ],
            "players": [
                {
                    "team": {"id": "12", "abbreviation": "KC"},
                    "statistics": [
                        {
                            "name": "passing",
                            "keys": ["completions/passingAttempts", "passingYards", "passingTouchdowns", "interceptions", "adjQBR", "sacks-sackYardsLost"],
                            "athletes": [
                                {"athlete": {"id": "3139477", "displayName": "Patrick Mahomes", "jersey": "15", "position": {"abbreviation": "QB"}}, "stats": ["25/34", "312", "3", "1", "88.4", "2-14"]},
                            ],
                        },
                        {
                            "name": "rushing",
                            "keys": ["rushingAttempts", "rushingYards", "yardsPerRushAttempt", "rushingTouchdowns", "longRushing"],
                            "athletes": [
                                {"athlete": {"id": "4361529", "displayName": "Isiah Pacheco", "jersey": "10", "position": {"abbreviation": "RB"}}, "stats": ["18", "92", "5.1", "1", "24"]},
                            ],
                        },
                        {
                            "name": "receiving",
                            "keys": ["receptions", "receivingYards", "yardsPerReception", "receivingTouchdowns", "longReception", "receivingTargets"],
                            "athletes": [
                                {"athlete": {"id": "15847", "displayName": "Travis Kelce", "jersey": "87", "position": {"abbreviation": "TE"}}, "stats": ["9", "118", "13.1", "2", "31", "11"]},
                            ],
                        },
                        {
                            "name": "defensive",
                            "keys": ["totalTackles", "soloTackles", "sacks", "tacklesForLoss", "interceptions"],
                            "athletes": [
                                {"athlete": {"id": "3044859", "displayName": "Chris Jones", "jersey": "95", "position": {"abbreviation": "DT"}}, "stats": ["5", "4", "1.5", "2", "0"]},
                            ],
                        },
                    ],
                },
                {
                    "team": {"id": "2", "abbreviation": "BUF"},
                    "statistics": [
                        {
                            "name": "passing",
                            "labels": ["C/ATT", "YDS", "TD", "INT", "QBR"],
                            "athletes": [
                                {"athlete": {"id": "3918298", "displayName": "Josh Allen", "jersey": "17", "position": {"abbreviation": "QB"}}, "stats": ["22/35", "275", "2", "1", "76.2"]},
                            ],
                        },
                        {
                            "name": "rushing",
                            "keys": ["rushingAttempts", "rushingYards"],
                            "athletes": [
                                {"athlete": {"id": "4379399", "displayName": "James Cook", "jersey": "4", "position": {"abbreviation": "RB"}}, "stats": ["14", "68"]},
                            ],
                        },
                        {
                            "name": "receiving",
                            "keys": ["receptions", "receivingYards", "receivingTouchdowns"],
                            "athletes": [
                                {"athlete": {"id": "4241372", "displayName": "Khalil Shakir", "jersey": "10", "position": {"abbreviation": "WR"}}, "stats": ["7", "84", "1"]},
                            ],
                        },
                    ],
                },
            ],
        },
    }

    monkeypatch.setattr(espn_nfl.session, "get", lambda *a, **kw: DummyResp(summary_payload))
    res = client.get("/api/nfl/games/401872999")
    assert res.status_code == 200
    data = res.get_json()

    # Backward-compatible + enriched metadata
    assert data["id"] == "401872999"
    assert data["homeQuarters"] == [7, 14, 3, 7]
    assert data["awayQuarters"] == [3, 7, 7, 7]
    assert data["homeOvertime"] == 0
    assert data["homeConference"] == "AFC"
    assert data["awayConference"] == "AFC"
    assert data["homeRecord"] == "4-0"
    assert data["awayRecord"] == "3-1"
    assert data["broadcast"] == "FOX"

    # Team stats
    ts = data["teamStats"]
    assert ts is not None
    assert ts["home"]["totalYards"] == "412"
    assert ts["away"]["totalYards"] == "355"
    assert len(ts["rows"]) == 13
    first_row = ts["rows"][0]
    assert first_row == {
        "key": "totalYards",
        "label": "Total Yards",
        "away": "355",
        "home": "412",
        "awayNum": 355.0,
        "homeNum": 412.0,
    }
    comp_row = next(r for r in ts["rows"] if r["key"] == "completionAttempts")
    assert comp_row["home"] == "25/34"
    assert comp_row["homeNum"] is None

    # Box score
    bs = data["boxScore"]
    kc_pass = bs["home"]["passing"][0]
    assert kc_pass["name"] == "Patrick Mahomes"
    assert kc_pass["cmpAtt"] == "25/34"
    assert kc_pass["yds"] == 312
    assert kc_pass["td"] == 3
    assert kc_pass["qbr"] == "88.4"
    assert kc_pass["sacks"] == "2-14"

    buf_pass = bs["away"]["passing"][0]
    assert buf_pass["name"] == "Josh Allen"
    assert buf_pass["yds"] == 275
    assert buf_pass["sacks"] == "0"  # missing column handled safely

    kc_def = bs["home"]["defensive"][0]
    assert kc_def["name"] == "Chris Jones"
    assert kc_def["sacks"] == 1.5
    assert kc_def["tot"] == 5

    # Top performers: top 6 sorted by yards descending
    tp = data["topPerformers"]
    assert len(tp) == 6
    assert [p["yards"] for p in tp] == [312, 275, 118, 92, 84, 68]
    assert tp[0]["name"] == "Patrick Mahomes"
    assert tp[0]["category"] == "Passing"
    assert tp[0]["team"] == "KC"

    # Drives
    assert len(data["drives"]) == 2
    assert data["drives"][0]["id"] == "d1"
    assert data["drives"][0]["plays"] == 2
    assert data["drives"][0]["isScore"] is True
    assert data["drives"][1]["id"] == "d2"
    assert data["drives"][1]["team"] == "BUF"


def test_nfl_single_game_handles_missing_boxscore_gracefully(client, monkeypatch):
    cache.store.pop("nfl:game_detail_v2_emptybox1", None)
    summary_payload = {
        "header": {
            "competitions": [
                {
                    "date": "2026-10-04T17:00Z",
                    "competitors": [
                        {"homeAway": "home", "team": {"id": "1", "abbreviation": "ATL", "displayName": "Atlanta Falcons"}},
                        {"homeAway": "away", "team": {"id": "29", "abbreviation": "CAR", "displayName": "Carolina Panthers"}},
                    ],
                }
            ]
        },
        "boxscore": None,
        "drives": {},
    }
    monkeypatch.setattr(espn_nfl.session, "get", lambda *a, **kw: DummyResp(summary_payload))
    res = client.get("/api/nfl/games/emptybox1")
    assert res.status_code == 200
    data = res.get_json()
    assert data["teamStats"] is None
    assert data["boxScore"] == {
        "home": {"passing": [], "rushing": [], "receiving": [], "defensive": []},
        "away": {"passing": [], "rushing": [], "receiving": [], "defensive": []},
    }
    assert data["topPerformers"] == []
    assert data["drives"] == []


def test_nfl_single_game_ignores_incomplete_cached_entry_and_sorts_players(client, monkeypatch):
    cache_key = "nfl:game_detail_v2_stale1"
    # Simulate legacy/incomplete cached entry missing boxScore and teamStats
    cache.set(cache_key, {"id": "stale1", "home": "Chiefs", "away": "Bills"}, ttl=3600, swr_ttl=86400)

    summary_payload = {
        "header": {
            "competitions": [
                {
                    "date": "2026-10-04T20:25Z",
                    "status": {"displayClock": "00:00", "type": {"state": "post", "completed": True, "detail": "Final"}},
                    "competitors": [
                        {
                            "homeAway": "home",
                            "score": "24",
                            "team": {"id": "12", "abbreviation": "KC", "displayName": "Kansas City Chiefs", "logo": "https://a.espncdn.com/i/teamlogos/nfl/500/kc.png"},
                        },
                        {
                            "homeAway": "away",
                            "score": "17",
                            "team": {"id": "28", "abbreviation": "WAS", "displayName": "Washington Commanders"},
                        },
                    ],
                }
            ]
        },
        "boxscore": {
            "teams": [
                {"team": {"id": "12", "abbreviation": "KC"}, "homeAway": "home", "statistics": [{"name": "totalYards", "displayValue": "350"}]},
                {"team": {"id": "28", "abbreviation": "WAS"}, "homeAway": "away", "statistics": [{"name": "totalYards", "displayValue": "280"}]},
            ],
            "players": [
                {
                    "team": {"id": "12", "abbreviation": "KC"},
                    "statistics": [
                        {
                            "name": "rushing",
                            "keys": ["rushingAttempts", "rushingYards"],
                            "athletes": [
                                {"athlete": {"id": "rb2", "displayName": "Backup RB", "position": {"abbreviation": "RB"}}, "stats": ["5", "22"]},
                                {"athlete": {"id": "rb1", "displayName": "Starter RB", "position": {"abbreviation": "RB"}}, "stats": ["18", "105"]},
                            ],
                        },
                        {
                            "name": "defensive",
                            "keys": ["totalTackles", "soloTackles"],
                            "athletes": [
                                {"athlete": {"id": "lb2", "displayName": "LB Two", "position": {"abbreviation": "LB"}}, "stats": ["4", "2"]},
                                {"athlete": {"id": "lb1", "displayName": "LB One", "position": {"abbreviation": "LB"}}, "stats": ["11", "8"]},
                            ],
                        },
                    ],
                }
            ],
        },
    }
    monkeypatch.setattr(espn_nfl.session, "get", lambda *a, **kw: DummyResp(summary_payload))

    res = client.get("/api/nfl/games/stale1")
    assert res.status_code == 200
    data = res.get_json()
    assert data["teamStats"]["home"]["totalYards"] == "350"
    assert [p["name"] for p in data["boxScore"]["home"]["rushing"]] == ["Starter RB", "Backup RB"]
    assert [p["name"] for p in data["boxScore"]["home"]["defensive"]] == ["LB One", "LB Two"]
    # Combiner logo optimization + WAS -> wsh fallback
    assert data["homeLogo"] == "https://a.espncdn.com/combiner/i?img=/i/teamlogos/nfl/500/kc.png&w=96&h=96"
    assert data["awayLogo"] == "https://a.espncdn.com/combiner/i?img=/i/teamlogos/nfl/500/scoreboard/wsh.png&w=96&h=96"


def test_nfl_single_game_final_with_empty_boxscore_uses_short_cache_ttl(client, monkeypatch):
    cache_key = "nfl:game_detail_v2_final_empty_1"
    cache.store.pop(cache_key, None)
    recorded_ttls = []
    orig_set = cache.set

    def spy_set(key, value, ttl=60, swr_ttl=None):
        if key == cache_key:
            recorded_ttls.append((ttl, swr_ttl))
        return orig_set(key, value, ttl=ttl, swr_ttl=swr_ttl)

    monkeypatch.setattr(cache, "set", spy_set)

    summary_payload = {
        "header": {
            "competitions": [
                {
                    "date": "2026-10-04T20:25Z",
                    "status": {"displayClock": "00:00", "type": {"state": "post", "completed": True, "detail": "Final"}},
                    "competitors": [
                        {"homeAway": "home", "score": "21", "team": {"id": "12", "abbreviation": "KC", "displayName": "Kansas City Chiefs"}},
                        {"homeAway": "away", "score": "14", "team": {"id": "2", "abbreviation": "BUF", "displayName": "Buffalo Bills"}},
                    ],
                }
            ]
        },
        "boxscore": {"teams": [], "players": []},
    }
    monkeypatch.setattr(espn_nfl.session, "get", lambda *a, **kw: DummyResp(summary_payload))

    res = client.get("/api/nfl/games/final_empty_1")
    assert res.status_code == 200
    assert len(recorded_ttls) == 1
    ttl, swr_ttl = recorded_ttls[0]
    assert ttl <= 60
    assert (ttl, swr_ttl) == (30, 120)


def test_nfl_scoreboard_optimizes_logo_urls(client, monkeypatch):
    cache.store.pop("nfl:today_games_v2", None)
    ev = _make_event("logo-1", "2026-10-04T17:00Z", "KC", "WAS")
    ev["competitions"][0]["competitors"][0]["team"]["logo"] = "https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/kc.png"
    ev["competitions"][0]["competitors"][1]["team"].pop("logo", None)
    monkeypatch.setattr(espn_nfl.session, "get", lambda *a, **kw: DummyResp({"events": [ev]}))

    res = client.get("/api/nfl/games/today")
    assert res.status_code == 200
    game = res.get_json()[0]
    assert game["homeLogo"] == "https://a.espncdn.com/combiner/i?img=/i/teamlogos/nfl/500/scoreboard/kc.png&w=96&h=96"
    assert game["awayLogo"] == "https://a.espncdn.com/combiner/i?img=/i/teamlogos/nfl/500/scoreboard/wsh.png&w=96&h=96"
    # Idempotency check if already combiner
    assert espn_nfl._optimize_logo_url(game["homeLogo"]) == game["homeLogo"]
