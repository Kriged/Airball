"""
API-Sports Football v3 Adapter (Top 5 Domestic + UEFA, Strict Quota Conservation)
Integrates https://v3.football.api-sports.io for real football scores using the
same SWR caching architecture as Airball's NBA and NFL adapters:
- `cache.get_with_swr(..., ttl=..., swr_ttl=..., ttl_resolver=...)`
- Immutable finished games/seasons cached long-term (24h soft / 7d hard)
- Single shared daily request (`fixtures?date=YYYY-MM-DD`) filtered strictly to
  Top 5 + UEFA competitions (never calls `fixtures?live=all`)
- Season fixtures (`fixtures?league=<id>&season=<yr>`) fetched once per finished
  season and cached for 7 days (1 API call per league per week!)
- Daily quota guard (`football_api_limiter`, 90/day reserve under 100/day free cap)
- Automatic skip during pytest/TESTING runs unless explicitly mocked
"""
from __future__ import annotations

import concurrent.futures
import datetime
import os
import re
import sys
import threading
import time
from typing import Any, Optional

import requests
from flask import jsonify

from backend.core.provider_client import ProviderUnavailableError, fetch_with_circuit_breaker
from backend.core.rate_limiter import football_api_limiter

API_BASE = "https://v3.football.api-sports.io"
GAME_ID_PREFIX = "apifb-"

# Strictly Top 5 European domestic leagues + UEFA competitions
TOP5_LEAGUE_IDS: dict[str, int] = {
    "epl": 39,
    "laliga": 140,
    "seriea": 135,
    "bundesliga": 78,
    "ligue1": 61,
}
UEFA_LEAGUE_IDS: dict[str, int] = {
    "ucl": 2,
    "uel": 3,
    "uecl": 848,
}
LEAGUE_SLUG_TO_ID: dict[str, int] = {**TOP5_LEAGUE_IDS, **UEFA_LEAGUE_IDS}
LEAGUE_ID_TO_SLUG: dict[int, str] = {v: k for k, v in LEAGUE_SLUG_TO_ID.items()}
ALLOWED_LEAGUE_IDS: frozenset[int] = frozenset(LEAGUE_SLUG_TO_ID.values())

# Cache lifetimes tuned for API-Sports Free tier (100 req/day)
TODAY_LIVE_TTL = 180          # 3 min soft when a Top 5 / UEFA match is LIVE
TODAY_LIVE_SWR = 900          # 15 min hard
TODAY_IDLE_TTL = 3600         # 1 hr soft when no Top 5 / UEFA match is LIVE
TODAY_IDLE_SWR = 86400        # 24 hr hard
PAST_DATE_TTL = 86400         # 24 hr soft for past dates
PAST_DATE_SWR = 604800        # 7 day hard
SEASON_FINAL_TTL = 604800     # 7 day soft for completed historical seasons (e.g. 2024-25)
SEASON_FINAL_SWR = 2592000    # 30 day hard
SEASON_ACTIVE_TTL = 21600     # 6 hr soft for active season fixtures
SEASON_ACTIVE_SWR = 86400     # 24 hr hard
STANDINGS_TTL = 86400         # 24 hr soft for standings
STANDINGS_SWR = 604800        # 7 day hard
DETAIL_LIVE_TTL = 120         # 2 min soft for live match detail
DETAIL_LIVE_SWR = 600         # 10 min hard
DETAIL_FINAL_TTL = 604800     # 7 day soft for completed match detail
DETAIL_FINAL_SWR = 2592000    # 30 day hard

_POS_MAP: dict[str, str] = {
    "G": "GK",
    "GK": "GK",
    "GOALKEEPER": "GK",
    "D": "DEF",
    "DEF": "DEF",
    "DEFENDER": "DEF",
    "M": "MID",
    "MID": "MID",
    "MIDFIELDER": "MID",
    "F": "FWD",
    "FWD": "FWD",
    "FORWARD": "FWD",
    "ATTACKER": "FWD",
}

_STAT_TYPE_MAP: dict[str, tuple[str, bool]] = {
    "ball possession": ("possession", True),
    "expected_goals": ("xG", False),
    "expected goals": ("xG", False),
    "total shots": ("shots", False),
    "shots on goal": ("shotsOnTarget", False),
    "shots on target": ("shotsOnTarget", False),
    "corner kicks": ("corners", False),
    "fouls": ("fouls", False),
    "total passes": ("passes", False),
    "passes %": ("passAccuracy", True),
    "passes accurate": ("passesAccurate", False),
    "offsides": ("offsides", False),
    "yellow cards": ("yellowCards", False),
    "red cards": ("redCards", False),
    "goalkeeper saves": ("saves", False),
}

_LIVE_SHORT = frozenset({"1H", "2H", "ET", "P", "LIVE", "INT"})
_HT_SHORT = frozenset({"HT", "BT"})
_FINAL_SHORT = frozenset({"FT", "AET", "PEN", "AWD", "WO"})
_POSTPONED_SHORT = frozenset({"PST", "SUSP", "CANC", "ABD"})

_PLAN_SEASON_CACHE_LOCK = threading.Lock()
_BLOCKED_SEASONS: set[int] = set()
_PREFERRED_SEASON: Optional[int] = None

_session = requests.Session()
_MEMORY_CACHE: dict[str, tuple[Any, float]] = {}
_MEMORY_CACHE_LOCK = threading.Lock()


def get_api_key() -> str:
    return (
        os.getenv("FOOTBALL_API_KEY")
        or os.getenv("API_SPORTS_KEY")
        or os.getenv("NFL_API_KEY")
        or ""
    ).strip()


def is_live_api_enabled() -> bool:
    """Return True when real API-Sports Football calls should be attempted."""
    if os.getenv("TESTING") == "1" or "pytest" in sys.modules:
        return False
    use_flag = os.getenv("USE_API_SPORTS", "true").strip().lower()
    if use_flag in ("false", "0", "no"):
        return False
    return bool(get_api_key())


def is_apisports_game_id(game_id: str) -> bool:
    return str(game_id or "").strip().lower().startswith(GAME_ID_PREFIX)


def _extract_fixture_id(game_id: str) -> Optional[int]:
    raw = str(game_id or "").strip()
    if not raw.lower().startswith(GAME_ID_PREFIX):
        return None
    suffix = raw[len(GAME_ID_PREFIX):]
    return int(suffix) if suffix.isdigit() else None


def _request_headers() -> dict[str, str]:
    return {
        "x-apisports-key": get_api_key(),
        "Accept": "application/json",
    }


def _has_api_errors(data: Any) -> bool:
    if not isinstance(data, dict):
        return True
    errors = data.get("errors")
    if isinstance(errors, dict) and len(errors) > 0:
        return True
    if isinstance(errors, list) and len(errors) > 0:
        return True
    return False


def _error_text(data: Any) -> str:
    if not isinstance(data, dict):
        return ""
    errors = data.get("errors")
    if isinstance(errors, dict):
        return " ".join(str(v) for v in errors.values()).lower()
    if isinstance(errors, list):
        return " ".join(str(v) for v in errors).lower()
    return ""


def _is_plan_season_error(data: Any) -> bool:
    txt = _error_text(data)
    return "free plan" in txt and "season" in txt


def _is_plan_date_error(data: Any) -> bool:
    txt = _error_text(data)
    return "free plan" in txt and "date" in txt


def _is_live_fixture_list(games: Any) -> bool:
    if not isinstance(games, list):
        return False
    return any(str(g.get("status", "")).upper() in ("LIVE", "HT") for g in games if isinstance(g, dict))


def _resolve_football_date_cache_policy(date_str: str) -> dict[str, Any]:
    """Mirror NBA/NFL `_resolve_*_date_cache_policy` with conservative API-Sports TTLs."""
    today_iso = datetime.datetime.now(datetime.timezone.utc).date().isoformat()
    cache_key = f"football:top5_date:{date_str}"

    if date_str < today_iso:
        def ttl_resolver(games):
            if isinstance(games, list) and games:
                if all(str(g.get("status", "")).upper() in ("FINAL", "POSTPONED") for g in games):
                    return PAST_DATE_TTL, PAST_DATE_SWR
                return TODAY_LIVE_TTL, TODAY_LIVE_SWR
            return PAST_DATE_TTL, PAST_DATE_SWR

        return {
            "cache_key": cache_key,
            "ttl": PAST_DATE_TTL,
            "swr_ttl": PAST_DATE_SWR,
            "ttl_resolver": ttl_resolver,
        }

    if date_str == today_iso:
        def ttl_resolver(games):
            if _is_live_fixture_list(games):
                return TODAY_LIVE_TTL, TODAY_LIVE_SWR
            return TODAY_IDLE_TTL, TODAY_IDLE_SWR

        return {
            "cache_key": cache_key,
            "ttl": TODAY_IDLE_TTL,
            "swr_ttl": TODAY_IDLE_SWR,
            "ttl_resolver": ttl_resolver,
        }

    def ttl_resolver(_games):
        return TODAY_IDLE_TTL, TODAY_IDLE_SWR

    return {
        "cache_key": cache_key,
        "ttl": TODAY_IDLE_TTL,
        "swr_ttl": TODAY_IDLE_SWR,
        "ttl_resolver": ttl_resolver,
    }


def _resolve_season_ttl_resolver(season: int):
    today = datetime.datetime.now(datetime.timezone.utc).date()
    current_season = today.year if today.month >= 7 else today.year - 1

    def ttl_resolver(games):
        if season < current_season:
            return SEASON_FINAL_TTL, SEASON_FINAL_SWR
        if _is_live_fixture_list(games):
            return TODAY_LIVE_TTL, TODAY_LIVE_SWR
        return SEASON_ACTIVE_TTL, SEASON_ACTIVE_SWR

    return ttl_resolver


def _candidate_seasons() -> list[int]:
    global _PREFERRED_SEASON
    today = datetime.datetime.now(datetime.timezone.utc).date()
    current_season = today.year if today.month >= 7 else today.year - 1
    candidates: list[int] = []
    with _PLAN_SEASON_CACHE_LOCK:
        if _PREFERRED_SEASON is not None:
            candidates.append(_PREFERRED_SEASON)
        for yr in (current_season, 2024, 2023):
            if yr not in candidates and yr not in _BLOCKED_SEASONS:
                candidates.append(yr)
    return candidates


def fetch_football_api(
    endpoint: str,
    params: Optional[dict[str, Any]] = None,
    *,
    cache_obj=None,
    ttl: int = 3600,
    swr_ttl: int = 86400,
    timeout: tuple[float, float] = (2.0, 4.0),
) -> dict[str, Any]:
    """Execute a cached, rate-limited, circuit-broken GET to API-Sports Football v3."""
    if isinstance(timeout, tuple) and len(timeout) == 2:
        timeout = (min(float(timeout[0]), 2.0), min(float(timeout[1]), 4.0))
    else:
        timeout = (2.0, min(float(timeout), 4.0))
    sorted_params = tuple(sorted((params or {}).items()))
    cache_key = f"apisports:fb:{endpoint.lstrip('/')}:{sorted_params}"
    now = time.time()

    if cache_obj is not None:
        with cache_obj.lock:
            entry = cache_obj.store.get(cache_key)
            if entry and now < entry["soft_expiry"]:
                return entry["value"]
            stale_val = entry["value"] if (entry and now < entry["hard_expiry"]) else None
    else:
        with _MEMORY_CACHE_LOCK:
            cached = _MEMORY_CACHE.get(cache_key)
            if cached and now < cached[1]:
                return cached[0]
            stale_val = cached[0] if cached else None

    if not get_api_key():
        return stale_val or {"response": [], "results": 0, "errors": {"config": "Missing FOOTBALL_API_KEY"}}

    if not football_api_limiter.can_call():
        print(f"[API-FOOTBALL] Daily quota guard hit (remaining: {football_api_limiter.remaining}).")
        return stale_val or {"response": [], "results": 0, "quota_exhausted": True}

    url = f"{API_BASE}/{endpoint.lstrip('/')}"
    try:
        resp = fetch_with_circuit_breaker(
            "api_sports_football",
            url,
            request_session=_session,
            headers=_request_headers(),
            params=params,
            timeout=timeout,
        )
        data = resp.json()
    except (ProviderUnavailableError, requests.RequestException, ValueError) as e:
        print(f"[API-FOOTBALL] Error fetching {endpoint} {params}: {e}")
        return stale_val or {"response": [], "results": 0, "errors": {"network": str(e)}}

    if not _has_api_errors(data):
        if cache_obj is not None:
            cache_obj.set(cache_key, data, ttl=ttl, swr_ttl=swr_ttl)
        else:
            with _MEMORY_CACHE_LOCK:
                _MEMORY_CACHE[cache_key] = (data, now + ttl)
    elif _is_plan_season_error(data) or _is_plan_date_error(data):
        # Cache plan restrictions for 24h so we never waste quota retrying them
        if cache_obj is not None:
            cache_obj.set(cache_key, data, ttl=86400, swr_ttl=604800)
        else:
            with _MEMORY_CACHE_LOCK:
                _MEMORY_CACHE[cache_key] = (data, now + 86400)

    return data


# ---------------------------------------------------------------------------
# NORMALIZATION HELPERS
# ---------------------------------------------------------------------------

def _make_abbr(name: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9 ]+", " ", str(name or "")).strip()
    if not cleaned:
        return "FC"
    words = [w for w in cleaned.split() if w.upper() not in ("FC", "CF", "SC", "AC", "AS", "SS", "FK", "SK", "CD", "CA", "UD", "SD")]
    base = words[0] if words else cleaned.split()[0]
    if len(words) >= 2 and len(base) <= 2:
        return (words[0][:1] + words[1][:2]).upper()
    return base[:3].upper()


def _slugify(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", str(name or "").lower()).strip("-")


def _normalize_status(status_info: dict[str, Any]) -> tuple[str, Optional[int], Optional[str]]:
    short = str(status_info.get("short") or "").strip().upper()
    elapsed = status_info.get("elapsed")
    extra = status_info.get("extra")

    if short in _HT_SHORT:
        return "HT", 45, "HT"
    if short in _LIVE_SHORT:
        minute_int = int(elapsed) if isinstance(elapsed, (int, float)) else None
        if minute_int is not None:
            clock = f"{minute_int}+{int(extra)}'" if isinstance(extra, (int, float)) and extra > 0 else f"{minute_int}'"
        else:
            clock = short if short != "LIVE" else "LIVE"
        return "LIVE", minute_int, clock
    if short in _FINAL_SHORT:
        label = short if short in ("AET", "PEN") else "FT"
        return "FINAL", 90, label
    if short in _POSTPONED_SHORT:
        return "POSTPONED", None, short
    return "UPCOMING", None, None


def _normalize_events(
    raw_events: Any,
    home_team_id: Any,
    away_team_id: Any,
    home_name: str,
    away_name: str,
    home_abbr: str,
    away_abbr: str,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    """Convert API-Sports fixture events into Airball events, goals, and CIR events."""
    if not isinstance(raw_events, list) or not raw_events:
        return [], [], []

    ordered = sorted(
        (ev for ev in raw_events if isinstance(ev, dict)),
        key=lambda ev: (
            int((ev.get("time") or {}).get("elapsed") or 0),
            int((ev.get("time") or {}).get("extra") or 0),
        ),
    )

    events: list[dict[str, Any]] = []
    goals: list[dict[str, Any]] = []
    cir_events: list[dict[str, Any]] = []
    score_home = 0
    score_away = 0

    for ev in ordered:
        time_info = ev.get("time") or {}
        elapsed = int(time_info.get("elapsed") or 0)
        extra = time_info.get("extra")
        extra_int = int(extra) if isinstance(extra, (int, float)) and extra > 0 else None

        team_info = ev.get("team") or {}
        tid = team_info.get("id")
        tname = str(team_info.get("name") or "")
        is_home = (tid is not None and str(tid) == str(home_team_id)) or (
            tid is None and tname.lower() == home_name.lower()
        )
        side = "home" if is_home else "away"
        tabbr = home_abbr if is_home else away_abbr
        tslug = _slugify(tname or (home_name if is_home else away_name))

        player_info = ev.get("player") or {}
        assist_info = ev.get("assist") or {}
        player_name = str(player_info.get("name") or "").strip() or "Player"
        player_id = f"apip-{player_info['id']}" if player_info.get("id") is not None else f"apip-{_slugify(player_name)}"
        assist_name = str(assist_info.get("name") or "").strip() or None
        assist_id = f"apip-{assist_info['id']}" if assist_info.get("id") is not None else None

        raw_type = str(ev.get("type") or "").strip().lower()
        raw_detail = str(ev.get("detail") or "").strip()
        detail_low = raw_detail.lower()

        ev_type = "event"
        description = raw_detail

        if raw_type == "goal":
            if "missed" in detail_low:
                ev_type = "missed_penalty"
                description = "Missed Penalty"
            elif "own" in detail_low:
                ev_type = "own_goal"
                if is_home:
                    score_home += 1
                else:
                    score_away += 1
                description = "Own Goal"
                goals.append({
                    "team": side,
                    "teamSlug": tslug,
                    "scorer": player_name,
                    "playerId": player_id,
                    "assist": None,
                    "assistId": None,
                    "minute": elapsed,
                    "addedTime": extra_int,
                    "type": "own_goal",
                })
                cir_events.append({
                    "minute": elapsed,
                    "type": "own_goal",
                    "team_id": str(home_team_id if is_home else away_team_id),
                    "player_id": player_id,
                    "is_home": is_home,
                })
            else:
                ev_type = "penalty_goal" if "penalty" in detail_low else "goal"
                if is_home:
                    score_home += 1
                else:
                    score_away += 1
                description = f"Assist: {assist_name}" if assist_name else ("Penalty" if ev_type == "penalty_goal" else "Goal")
                goals.append({
                    "team": side,
                    "teamSlug": tslug,
                    "scorer": player_name,
                    "playerId": player_id,
                    "assist": assist_name,
                    "assistId": assist_id,
                    "minute": elapsed,
                    "addedTime": extra_int,
                    "type": ev_type,
                })
                cir_events.append({
                    "minute": elapsed,
                    "type": ev_type,
                    "team_id": str(home_team_id if is_home else away_team_id),
                    "player_id": player_id,
                    "assist_player_id": assist_id,
                    "is_home": is_home,
                })
        elif raw_type == "card":
            if "red" in detail_low:
                ev_type = "red_card"
                description = raw_detail or "Red Card"
                cir_events.append({
                    "minute": elapsed,
                    "type": "red_card",
                    "team_id": str(home_team_id if is_home else away_team_id),
                    "player_id": player_id,
                    "is_home": is_home,
                })
            else:
                ev_type = "yellow_card"
                description = raw_detail or "Yellow Card"
                cir_events.append({
                    "minute": elapsed,
                    "type": "yellow_card",
                    "team_id": str(home_team_id if is_home else away_team_id),
                    "player_id": player_id,
                    "is_home": is_home,
                })
        elif raw_type == "subst":
            ev_type = "substitution"
            player_in = assist_name or "Sub"
            description = f"{player_in} on for {player_name}"
        elif raw_type == "var":
            ev_type = "var"
            description = raw_detail or "VAR Decision"

        ev_obj: dict[str, Any] = {
            "minute": elapsed,
            "addedTime": extra_int,
            "type": ev_type,
            "team": side,
            "teamAbbr": tabbr,
            "teamSlug": tslug,
            "player": player_name,
            "playerId": player_id,
            "assist": assist_name,
            "assistId": assist_id,
            "detail": description,
            "scoreHome": score_home,
            "scoreAway": score_away,
        }
        if ev_type == "substitution":
            ev_obj["playerIn"] = assist_name or "Sub"
            ev_obj["playerInId"] = assist_id
            ev_obj["playerOut"] = player_name
            ev_obj["playerOutId"] = player_id
        events.append(ev_obj)

    return events, goals, cir_events


def _parse_stat_value(raw_val: Any) -> Optional[float | int]:
    if raw_val is None or raw_val == "":
        return None
    if isinstance(raw_val, (int, float)):
        return raw_val
    cleaned = str(raw_val).replace("%", "").strip()
    if not cleaned:
        return None
    try:
        if "." in cleaned:
            return round(float(cleaned), 2)
        return int(cleaned)
    except ValueError:
        return None


def _normalize_statistics(
    raw_stats: Any,
    home_team_id: Any,
    away_team_id: Any,
) -> dict[str, dict[str, Any]]:
    if not isinstance(raw_stats, list) or not raw_stats:
        return {}

    result: dict[str, dict[str, Any]] = {}
    for team_entry in raw_stats:
        if not isinstance(team_entry, dict):
            continue
        tid = (team_entry.get("team") or {}).get("id")
        side = "home" if str(tid) == str(home_team_id) else "away"
        for item in team_entry.get("statistics") or []:
            if not isinstance(item, dict):
                continue
            raw_label = str(item.get("type") or "").strip().lower()
            mapped = _STAT_TYPE_MAP.get(raw_label)
            if not mapped:
                continue
            key, _is_pct = mapped
            val = _parse_stat_value(item.get("value"))
            if val is None:
                continue
            result.setdefault(key, {"home": 0, "away": 0})[side] = val

    return result


def _normalize_lineup_player(raw_entry: dict[str, Any], team_id: Any, is_starter: bool) -> Optional[dict[str, Any]]:
    p = raw_entry.get("player") if isinstance(raw_entry.get("player"), dict) else raw_entry
    if not isinstance(p, dict):
        return None
    raw_pid = p.get("id")
    name = str(p.get("name") or "").strip()
    if not name and raw_pid is None:
        return None
    pid = f"apip-{raw_pid}" if raw_pid is not None else f"apip-{_slugify(name)}"
    pos = _POS_MAP.get(str(p.get("pos") or "").strip().upper(), "MID")
    return {
        "id": pid,
        "player_id": pid,
        "name": name or pid,
        "number": p.get("number"),
        "position": pos,
        "pos": pos,
        "team_id": str(team_id),
        "is_starter": is_starter,
        "isStarter": is_starter,
        "grid": p.get("grid"),
    }


def _normalize_lineups(
    raw_lineups: Any,
    home_team_id: Any,
    away_team_id: Any,
) -> dict[str, dict[str, Any]]:
    out = {
        "home": {"formation": "", "starters": [], "bench": []},
        "away": {"formation": "", "starters": [], "bench": []},
    }
    if not isinstance(raw_lineups, list) or not raw_lineups:
        return out

    for entry in raw_lineups:
        if not isinstance(entry, dict):
            continue
        team = entry.get("team") or {}
        tid = team.get("id")
        side = "home" if str(tid) == str(home_team_id) else "away"
        starters = []
        for s in entry.get("startXI") or []:
            norm = _normalize_lineup_player(s, tid, True)
            if norm:
                starters.append(norm)
        bench = []
        for b in entry.get("substitutes") or []:
            norm = _normalize_lineup_player(b, tid, False)
            if norm:
                bench.append(norm)
        out[side] = {
            "formation": str(entry.get("formation") or ""),
            "starters": starters,
            "bench": bench,
        }
    return out


def _enrich_lineups_from_events(lineups: dict[str, dict[str, Any]], events: list[dict[str, Any]]) -> None:
    """Attach subbedIn/subbedOut metadata onto lineups from normalized substitution events."""
    for ev in events:
        if ev.get("type") != "substitution":
            continue
        side = ev.get("team")
        if side not in ("home", "away"):
            continue
        side_data = lineups.get(side)
        if not isinstance(side_data, dict):
            continue
        ev_min = ev.get("minute")
        added = f"+{ev['addedTime']}" if ev.get("addedTime") else ""
        sub_min = f"{ev_min}{added}'" if ev_min not in (None, "") else None
        p_in_id = ev.get("playerInId") or ev.get("assistId")
        p_in_name = ev.get("playerIn") or ev.get("assist") or ""
        p_out_id = ev.get("playerOutId") or ev.get("playerId")
        p_out_name = ev.get("playerOut") or ev.get("player") or ""

        for p in side_data.get("bench") or []:
            if (p_in_id and p.get("id") == p_in_id) or (p_in_name and p.get("name") == p_in_name):
                p["subbedIn"] = True
                if sub_min and not p.get("subMinute"):
                    p["subMinute"] = sub_min
                if (p_out_id or p_out_name) and not p.get("subbedInFor"):
                    p["subbedInFor"] = {"id": p_out_id or "", "name": p_out_name, "number": ""}

        for p in side_data.get("starters") or []:
            if (p_out_id and p.get("id") == p_out_id) or (p_out_name and p.get("name") == p_out_name):
                p["subbedOut"] = True
                if sub_min and not p.get("subMinute"):
                    p["subMinute"] = sub_min
                if (p_in_id or p_in_name) and not p.get("subbedOutFor"):
                    p["subbedOutFor"] = {"id": p_in_id or "", "name": p_in_name, "number": ""}


def format_fixture(raw: dict[str, Any], *, include_events: bool = True) -> dict[str, Any]:
    """Normalize an API-Sports Football v3 fixture into Airball's football game model."""
    fixture = raw.get("fixture") or {}
    league = raw.get("league") or {}
    teams = raw.get("teams") or {}
    goals_obj = raw.get("goals") or {}
    score_obj = raw.get("score") or {}
    venue = fixture.get("venue") or {}
    status_info = fixture.get("status") or {}

    fid = fixture.get("id")
    game_id = f"{GAME_ID_PREFIX}{fid}"
    league_id = league.get("id")
    league_slug = LEAGUE_ID_TO_SLUG.get(league_id, "")
    league_name = str(league.get("name") or "Football")
    league_country = str(league.get("country") or "")

    home = teams.get("home") or {}
    away = teams.get("away") or {}
    home_id = home.get("id")
    away_id = away.get("id")
    home_name = str(home.get("name") or "Home")
    away_name = str(away.get("name") or "Away")
    home_abbr = _make_abbr(home_name)
    away_abbr = _make_abbr(away_name)

    status, minute, clock = _normalize_status(status_info)
    iso_date = str(fixture.get("date") or "")
    date_str = iso_date[:10] if len(iso_date) >= 10 else ""

    home_score = goals_obj.get("home")
    away_score = goals_obj.get("away")
    if status == "UPCOMING":
        home_score = None
        away_score = None
    else:
        home_score = int(home_score) if home_score is not None else 0
        away_score = int(away_score) if away_score is not None else 0

    round_raw = str(league.get("round") or "").strip()
    season_year = league.get("season")
    season_label = f"{season_year}-{str(season_year + 1)[-2:]}" if isinstance(season_year, int) else ""

    formatted: dict[str, Any] = {
        "id": game_id,
        "fixtureId": fid,
        "dataSource": "apisports",
        "league": league_slug,
        "leagueId": league_id,
        "leagueName": league_name,
        "leagueCountry": league_country,
        "leagueLogo": league.get("logo"),
        "season": season_label,
        "round": round_raw,
        "matchday": round_raw or league_name,
        "status": status,
        "statusDetail": str(status_info.get("long") or status),
        "minute": minute,
        "clock": clock,
        "date": date_str,
        "isoDate": iso_date,
        "venue": str(venue.get("name") or venue.get("city") or ""),
        "city": str(venue.get("city") or ""),
        "referee": str(fixture.get("referee") or ""),
        "homeId": str(home_id) if home_id is not None else "",
        "home": home_name,
        "homeShort": home_name,
        "homeAbbr": home_abbr,
        "homeSlug": _slugify(home_name),
        "homeLogo": home.get("logo") or "",
        "homeColor": "#408a71",
        "homeScore": home_score,
        "awayId": str(away_id) if away_id is not None else "",
        "away": away_name,
        "awayShort": away_name,
        "awayAbbr": away_abbr,
        "awaySlug": _slugify(away_name),
        "awayLogo": away.get("logo") or "",
        "awayColor": "#285a48",
        "awayScore": away_score,
        "halftimeScore": score_obj.get("halftime"),
        "fulltimeScore": score_obj.get("fulltime"),
    }

    if include_events and isinstance(raw.get("events"), list) and raw["events"]:
        events, goals_list, cir_events = _normalize_events(
            raw["events"], home_id, away_id, home_name, away_name, home_abbr, away_abbr
        )
        formatted["events"] = events
        formatted["goals"] = goals_list
        formatted["cirEvents"] = cir_events

    return formatted


# ---------------------------------------------------------------------------
# PUBLIC SWR-CACHED ACCESSORS (STRICTLY TOP 5 + UEFA ONLY)
# ---------------------------------------------------------------------------

def get_top5_fixtures_for_date(date_str: Optional[str] = None, cache_obj=None) -> list[dict[str, Any]]:
    """
    Fetch fixtures for ONE date in ONE API call and filter strictly to Top 5 + UEFA.
    Uses `cache.get_with_swr` + `ttl_resolver` (mirroring NBA/NFL date caching).
    """
    target_date = date_str or datetime.datetime.now(datetime.timezone.utc).date().isoformat()
    policy = _resolve_football_date_cache_policy(target_date)

    def _compute() -> list[dict[str, Any]]:
        raw = fetch_football_api(
            "fixtures",
            params={"date": target_date},
            cache_obj=cache_obj,
            ttl=policy["ttl"],
            swr_ttl=policy["swr_ttl"],
        )
        items = raw.get("response") or []
        if not isinstance(items, list):
            return []
        filtered = [
            format_fixture(f, include_events=False)
            for f in items
            if isinstance(f, dict) and (f.get("league") or {}).get("id") in ALLOWED_LEAGUE_IDS
        ]
        filtered.sort(key=lambda g: str(g.get("isoDate") or ""))
        return filtered

    if cache_obj is not None:
        return cache_obj.get_with_swr(
            policy["cache_key"],
            _compute,
            ttl=policy["ttl"],
            swr_ttl=policy["swr_ttl"],
            ttl_resolver=policy["ttl_resolver"],
        ) or []
    return _compute()


def get_league_season_fixtures(league_slug: str, cache_obj=None) -> list[dict[str, Any]]:
    """
    Fetch all real fixtures for a Top 5 / UEFA league season in ONE cached call.
    Completed historical seasons (e.g. 2024-25 on free plan) are cached for 7 days
    soft / 30 days hard — costing only 1 API call per league per week!
    """
    global _PREFERRED_SEASON
    league_id = LEAGUE_SLUG_TO_ID.get(league_slug.lower())
    if league_id is None:
        return []

    for season in _candidate_seasons():
        cache_key = f"football:season_fixtures:{league_slug.lower()}:{season}"
        ttl_resolver = _resolve_season_ttl_resolver(season)

        def _compute(lid=league_id, yr=season):
            raw = fetch_football_api(
                "fixtures",
                params={"league": lid, "season": yr},
                cache_obj=cache_obj,
                ttl=SEASON_FINAL_TTL,
                swr_ttl=SEASON_FINAL_SWR,
            )
            if _is_plan_season_error(raw):
                with _PLAN_SEASON_CACHE_LOCK:
                    _BLOCKED_SEASONS.add(yr)
                return None  # Signal restricted season so we fall back cleanly
            items = raw.get("response") or []
            if not isinstance(items, list) or not items:
                return []
            formatted = [
                format_fixture(f, include_events=False)
                for f in items
                if isinstance(f, dict)
            ]
            formatted.sort(key=lambda g: str(g.get("isoDate") or ""))
            return formatted

        if cache_obj is not None:
            result = cache_obj.get_with_swr(
                cache_key,
                _compute,
                ttl=SEASON_ACTIVE_TTL,
                swr_ttl=SEASON_ACTIVE_SWR,
                ttl_resolver=ttl_resolver,
            )
        else:
            result = _compute()

        if result is None:
            continue
        if result:
            with _PLAN_SEASON_CACHE_LOCK:
                _PREFERRED_SEASON = season
            return result

    return []


def get_league_fixtures(league_slug: str, date_str: Optional[str] = None, cache_obj=None) -> list[dict[str, Any]]:
    """
    Return real fixtures for a Top 5 / UEFA league:
    1. If today/date_str has real fixtures for that league, return them.
    2. Otherwise (when no date filter was given), return that league's real
       historical/season fixtures (1 cached API call per league per week!).
    """
    slug = league_slug.lower()
    if slug not in LEAGUE_SLUG_TO_ID:
        return []

    if date_str:
        day_all = get_top5_fixtures_for_date(date_str=date_str, cache_obj=cache_obj)
        return [g for g in day_all if g.get("league") == slug]

    today_all = get_top5_fixtures_for_date(cache_obj=cache_obj)
    today_league = [g for g in today_all if g.get("league") == slug]
    if today_league:
        return today_league

    return get_league_season_fixtures(slug, cache_obj=cache_obj)


def get_fixture_detail(game_id: str, cache_obj=None) -> Optional[dict[str, Any]]:
    """
    Fetch full fixture detail (events, lineups, statistics).
    Mirrors NBA/NFL immutable final-game caching (`football:final_game:<id>`).
    """
    fid = _extract_fixture_id(game_id)
    if fid is None:
        return None

    final_key = f"football:final_game:{game_id}"
    if cache_obj is not None:
        cached_final = cache_obj.get(final_key)
        if cached_final is not None:
            return cached_final

    def _compute_detail() -> Optional[dict[str, Any]]:
        raw = fetch_football_api(
            "fixtures",
            params={"id": fid},
            cache_obj=cache_obj,
            ttl=DETAIL_LIVE_TTL,
            swr_ttl=DETAIL_LIVE_SWR,
        )
        items = raw.get("response") or []
        if not isinstance(items, list) or not items:
            return None

        raw_f = items[0]
        base = format_fixture(raw_f, include_events=True)
        status = base["status"]
        raw_short = str(((raw_f.get("fixture") or {}).get("status") or {}).get("short") or "").strip().upper()
        is_final = status == "FINAL" or raw_short in _FINAL_SHORT
        detail_ttl = DETAIL_FINAL_TTL if is_final else DETAIL_LIVE_TTL
        detail_swr = DETAIL_FINAL_SWR if is_final else DETAIL_LIVE_SWR

        home_id = (raw_f.get("teams") or {}).get("home", {}).get("id")
        away_id = (raw_f.get("teams") or {}).get("away", {}).get("id")

        need_events = "events" not in base and status != "UPCOMING"
        if status != "UPCOMING":
            with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
                fut_events = (
                    pool.submit(
                        fetch_football_api,
                        "fixtures/events",
                        params={"fixture": fid},
                        cache_obj=cache_obj,
                        ttl=detail_ttl,
                        swr_ttl=detail_swr,
                    )
                    if need_events
                    else None
                )
                fut_lineups = pool.submit(
                    fetch_football_api,
                    "fixtures/lineups",
                    params={"fixture": fid},
                    cache_obj=cache_obj,
                    ttl=max(detail_ttl, 600),
                    swr_ttl=detail_swr,
                )
                fut_stats = pool.submit(
                    fetch_football_api,
                    "fixtures/statistics",
                    params={"fixture": fid},
                    cache_obj=cache_obj,
                    ttl=detail_ttl,
                    swr_ttl=detail_swr,
                )
                ev_raw = fut_events.result() if fut_events is not None else None
                lu_raw = fut_lineups.result()
                st_raw = fut_stats.result()

            if need_events and ev_raw is not None:
                events, goals_list, cir_events = _normalize_events(
                    ev_raw.get("response") or [],
                    home_id,
                    away_id,
                    base["home"],
                    base["away"],
                    base["homeAbbr"],
                    base["awayAbbr"],
                )
                base["events"] = events
                base["goals"] = goals_list
                base["cirEvents"] = cir_events
            else:
                base.setdefault("events", [])
                base.setdefault("goals", [])
                base.setdefault("cirEvents", [])

            base["lineups"] = _normalize_lineups(lu_raw.get("response") or [], home_id, away_id)
            _enrich_lineups_from_events(base["lineups"], base.get("events") or [])
            base["stats"] = _normalize_statistics(st_raw.get("response") or [], home_id, away_id)
        else:
            base.setdefault("events", [])
            base.setdefault("goals", [])
            base.setdefault("cirEvents", [])
            base["lineups"] = {
                "home": {"formation": "", "starters": [], "bench": []},
                "away": {"formation": "", "starters": [], "bench": []},
            }
            base["stats"] = {}

        if is_final and cache_obj is not None:
            cache_obj.set(final_key, base, ttl=DETAIL_FINAL_TTL, swr_ttl=DETAIL_FINAL_SWR)

        return base

    if cache_obj is not None:
        return cache_obj.get_with_swr(
            f"football:game_detail:{game_id}",
            _compute_detail,
            ttl=DETAIL_LIVE_TTL,
            swr_ttl=DETAIL_LIVE_SWR,
            ttl_resolver=lambda g: (
                (DETAIL_FINAL_TTL, DETAIL_FINAL_SWR)
                if isinstance(g, dict) and str(g.get("status", "")).upper() in ("FINAL", "FT", "AET", "PEN")
                else (DETAIL_LIVE_TTL, DETAIL_LIVE_SWR)
            ),
        )
    return _compute_detail()


def _resolve_team_slug_match(team_name: str, teams_by_slug: Optional[dict[str, dict[str, Any]]]) -> str:
    if not teams_by_slug:
        return ""
    slug = _slugify(team_name)
    if slug in teams_by_slug:
        return slug
    aliases = {
        "manchester-city": "man-city",
        "manchester-united": "man-united",
        "tottenham-hotspur": "tottenham",
        "newcastle-united": "newcastle",
        "west-ham-united": "west-ham",
        "wolverhampton-wanderers": "wolves",
        "brighton-and-hove-albion": "brighton",
        "nottingham-forest": "nottingham-forest",
        "atletico-madrid": "atletico-madrid",
        "paris-saint-germain": "psg",
        "inter": "inter-milan",
        "milan": "ac-milan",
        "bayer-04-leverkusen": "bayer-leverkusen",
        "borussia-m-gladbach": "gladbach",
    }
    aliased = aliases.get(slug)
    if aliased and aliased in teams_by_slug:
        return aliased
    low = str(team_name or "").lower()
    for tslug, tmeta in teams_by_slug.items():
        if str(tmeta.get("name") or "").lower() == low:
            return tslug
    return ""


def _infer_zone(description: str) -> str:
    desc = str(description or "").lower()
    if "champions league" in desc or "round of 16" in desc or "1/8-finals" in desc:
        return "ucl" if "champions league" in desc else "r16"
    if "europa league" in desc:
        return "uel"
    if "conference league" in desc:
        return "uecl"
    if "play-off" in desc or "playoff" in desc:
        return "playoff"
    if "relegation" in desc:
        return "relegation"
    return ""


def get_standings(
    league_slug: str,
    *,
    cache_obj=None,
    league_meta: Optional[dict[str, Any]] = None,
    teams_by_slug: Optional[dict[str, dict[str, Any]]] = None,
) -> Optional[dict[str, Any]]:
    """Fetch real standings from API-Sports with SWR caching (24h soft / 7d hard)."""
    global _PREFERRED_SEASON
    league_id = LEAGUE_SLUG_TO_ID.get(league_slug.lower())
    if league_id is None:
        return None

    def _compute() -> Optional[dict[str, Any]]:
        global _PREFERRED_SEASON
        chosen_data = None
        chosen_season = None
        for season in _candidate_seasons():
            raw = fetch_football_api(
                "standings",
                params={"league": league_id, "season": season},
                cache_obj=cache_obj,
                ttl=STANDINGS_TTL,
                swr_ttl=STANDINGS_SWR,
            )
            if _is_plan_season_error(raw):
                with _PLAN_SEASON_CACHE_LOCK:
                    _BLOCKED_SEASONS.add(season)
                continue
            resp = raw.get("response") or []
            if isinstance(resp, list) and resp:
                chosen_data = resp[0]
                chosen_season = season
                with _PLAN_SEASON_CACHE_LOCK:
                    _PREFERRED_SEASON = season
                break

        if not chosen_data or not isinstance(chosen_data, dict):
            return None

        league_obj = chosen_data.get("league") or {}
        groups = league_obj.get("standings") or []
        if not isinstance(groups, list) or not groups:
            return None
        table_rows = groups[0] if isinstance(groups[0], list) else []
        if not table_rows:
            return None

        normalized_rows: list[dict[str, Any]] = []
        for row in table_rows:
            if not isinstance(row, dict):
                continue
            team = row.get("team") or {}
            stats = row.get("all") or {}
            goals = stats.get("goals") or {}
            tname = str(team.get("name") or "")
            matched_slug = _resolve_team_slug_match(tname, teams_by_slug)
            form_str = str(row.get("form") or "").upper()
            form_list = [ch for ch in form_str if ch in ("W", "D", "L")][-5:]
            mp = int(stats.get("played") or 0)
            w = int(stats.get("win") or 0)
            d = int(stats.get("draw") or 0)
            l = int(stats.get("lose") or 0)
            gf = int(goals.get("for") or 0)
            ga = int(goals.get("against") or 0)
            gd = int(row.get("goalsDiff") if row.get("goalsDiff") is not None else (gf - ga))
            pts = int(row.get("points") or 0)

            normalized_rows.append({
                "rank": int(row.get("rank") or len(normalized_rows) + 1),
                "teamId": team.get("id"),
                "teamSlug": matched_slug,
                "team": tname,
                "shortName": tname,
                "abbr": _make_abbr(tname),
                "logo": team.get("logo") or "",
                "color": (league_meta or {}).get("color") or "#408a71",
                "mp": mp,
                "w": w,
                "d": d,
                "l": l,
                "gf": gf,
                "ga": ga,
                "gd": gd,
                "pts": pts,
                "form": form_list,
                "zone": _infer_zone(row.get("description") or ""),
                "zoneLabel": str(row.get("description") or ""),
            })

        season_label = f"{chosen_season}-{str(chosen_season + 1)[-2:]}" if chosen_season else ""
        out_league = dict(league_meta or {"slug": league_slug, "name": league_obj.get("name") or league_slug})
        if season_label:
            out_league["season"] = season_label
        if league_obj.get("logo"):
            out_league["logo"] = league_obj["logo"]

        return {
            "league": out_league,
            "zones": (league_meta or {}).get("zones") or [],
            "standings": normalized_rows,
            "season": season_label,
            "dataSource": "apisports",
        }

    if cache_obj is not None:
        return cache_obj.get_with_swr(
            f"football:standings:{league_slug.lower()}",
            _compute,
            ttl=STANDINGS_TTL,
            swr_ttl=STANDINGS_SWR,
        )
    return _compute()


def get_status(cache_obj=None) -> dict[str, Any]:
    """Check API-Sports Football account status and daily quota."""
    is_configured = bool(get_api_key())
    if not is_configured:
        return {
            "status": "unconfigured",
            "provider": "API-Sports Football v3",
            "sport": "Football (Soccer)",
            "is_configured": False,
            "api_key": "unconfigured",
        }
    raw = fetch_football_api("status", cache_obj=cache_obj, ttl=900, swr_ttl=3600)
    resp = raw.get("response") or {}
    if isinstance(resp, list):
        resp = resp[0] if resp and isinstance(resp[0], dict) else {}
    sub = resp.get("subscription") if isinstance(resp, dict) else {}
    reqs = resp.get("requests") if isinstance(resp, dict) else {}
    sub = sub if isinstance(sub, dict) else {}
    reqs = reqs if isinstance(reqs, dict) else {}
    return {
        "status": "active" if sub.get("active", True) else "inactive",
        "provider": "API-Sports Football v3",
        "sport": "Football (Soccer)",
        "is_configured": True,
        "api_key": "***configured***",
        "plan": sub.get("plan", "Free"),
        "quota_daily_limit": reqs.get("limit_day", 100),
        "quota_current_used": reqs.get("current", 0),
        "quota_remaining_limiter": football_api_limiter.remaining,
    }


def register_routes(app, cache):
    """Register API-Sports Football status route (no live-world waste endpoint)."""

    @app.route("/api/football/apisports/status")
    def football_api_status():
        return jsonify(cache.get_with_swr(
            "football:apisports:status",
            lambda: get_status(cache_obj=cache),
            ttl=900,
            swr_ttl=3600,
        ))
