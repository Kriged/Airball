"""
ESPN Soccer Adapter (Real 2026-27 Season — Top 5 Domestic + UEFA)
Mirrors Airball's `espn_nba.py`, `espn_nfl.py`, and `espn_ufc.py` adapters:
- Uses `backend.core.provider_client.session` (connection pool + circuit breaker)
- Uses `cache.get_with_swr(..., ttl=..., swr_ttl=..., ttl_resolver=...)`
- No API key required, no 100/day free-tier cap, no stale 2024-25 limit!
- Covers ALL 8 competitions with live 2026-27 data:
    epl (eng.1), laliga (esp.1), seriea (ita.1), bundesliga (ger.1),
    ligue1 (fra.1), ucl (uefa.champions), uel (uefa.europa), uecl (uefa.europa.conf)
"""
from __future__ import annotations

import concurrent.futures
import datetime
import re
import sys
from typing import Any, Optional

from backend.core.provider_client import ProviderUnavailableError, session

ESPN_SITE_SOCCER = "https://site.api.espn.com/apis/site/v2/sports/soccer"
ESPN_V2_SOCCER = "https://site.api.espn.com/apis/v2/sports/soccer"
ESPN_CORE_SOCCER = "https://sports.core.api.espn.com/v2/sports/soccer/leagues"

KIT_CLASH_DISTANCE_THRESHOLD = 115.0

GAME_ID_PREFIX = "espn-"

LEAGUE_SLUG_TO_ESPN: dict[str, str] = {
    "epl": "eng.1",
    "laliga": "esp.1",
    "seriea": "ita.1",
    "bundesliga": "ger.1",
    "ligue1": "fra.1",
    "ucl": "uefa.champions",
    "uel": "uefa.europa",
    "uecl": "uefa.europa.conf",
}
ESPN_TO_LEAGUE_SLUG: dict[str, str] = {v: k for k, v in LEAGUE_SLUG_TO_ESPN.items()}

LEAGUE_NAMES: dict[str, str] = {
    "epl": "Premier League",
    "laliga": "La Liga",
    "seriea": "Serie A",
    "bundesliga": "Bundesliga",
    "ligue1": "Ligue 1",
    "ucl": "Champions League",
    "uel": "Europa League",
    "uecl": "Conference League",
}

# TTLs mirroring NBA/NFL adapters
SCOREBOARD_LIVE_TTL = 25
SCOREBOARD_LIVE_SWR = 300
SCOREBOARD_IDLE_TTL = 300
SCOREBOARD_IDLE_SWR = 3600
PAST_DATE_TTL = 21600
PAST_DATE_SWR = 86400
STANDINGS_TTL = 1800
STANDINGS_SWR = 86400
CALENDAR_TTL = 21600
CALENDAR_SWR = 86400
DETAIL_LIVE_TTL = 25
DETAIL_LIVE_SWR = 300
DETAIL_FINAL_TTL = 604800     # 7 day soft
DETAIL_FINAL_SWR = 2592000    # 30 day hard
DETAIL_FINAL_NO_XG_TTL = 300  # 5 min soft when FINAL match is missing xG (so it retries)
DETAIL_FINAL_NO_XG_SWR = 1800 # 30 min hard
UNIFORMS_TTL = 604800         # 7 day soft
UNIFORMS_SWR = 2592000        # 30 day hard
MOMENTUM_FINAL_TTL = 604800   # 7 day soft
MOMENTUM_FINAL_SWR = 2592000  # 30 day hard
MOMENTUM_LIVE_TTL = 25        # 25s soft during live matches
MOMENTUM_LIVE_SWR = 300       # 5 min hard
MOMENTUM_EMPTY_TTL = 300      # 5 min soft when ESPN hasn't published momentum yet
MOMENTUM_EMPTY_SWR = 1800     # 30 min hard
MOMENTUM_PROB_CAP = 0.085     # Scales ESPN threat probability into crisp 0-100 peaks
MOMENTUM_URL_LIMIT = 200      # Full 90+stoppage (and ET) fits in one page

_COMPETITOR_ID_RE = re.compile(r"/competitors/(\d+)")
_CLOCK_PARTS_RE = re.compile(r"^(\d+)(?:\s*'\s*)?(?:\+\s*(\d+))?")

_POS_MAP: dict[str, str] = {
    "G": "GK",
    "GK": "GK",
    "GOALKEEPER": "GK",
    "D": "DEF",
    "DEF": "DEF",
    "CD": "DEF",
    "CB": "DEF",
    "LB": "DEF",
    "RB": "DEF",
    "WB": "DEF",
    "DEFENDER": "DEF",
    "M": "MID",
    "MID": "MID",
    "CM": "MID",
    "CDM": "MID",
    "CAM": "MID",
    "LM": "MID",
    "RM": "MID",
    "AM": "MID",
    "MIDFIELDER": "MID",
    "F": "FWD",
    "FWD": "FWD",
    "ST": "FWD",
    "CF": "FWD",
    "LW": "FWD",
    "RW": "FWD",
    "FORWARD": "FWD",
    "STRIKER": "FWD",
    "ATTACKER": "FWD",
    "SUB": "SUB",
    "SUBSTITUTE": "SUB",
}


def is_live_api_enabled() -> bool:
    """Return True outside unit-test mode so pytest stays fast & deterministic."""
    import os
    if os.getenv("TESTING") == "1" or "pytest" in sys.modules:
        return False
    return True


def is_espn_game_id(game_id: str) -> bool:
    return str(game_id or "").strip().lower().startswith(GAME_ID_PREFIX)


def parse_espn_game_id(game_id: str) -> tuple[Optional[str], Optional[str]]:
    """Parse 'espn-<league_slug>-<event_id>' -> (league_slug, event_id)."""
    raw = str(game_id or "").strip()
    if not raw.lower().startswith(GAME_ID_PREFIX):
        return None, None
    rest = raw[len(GAME_ID_PREFIX):]
    parts = rest.split("-", 1)
    if len(parts) != 2:
        return None, None
    league_slug, event_id = parts[0].lower(), parts[1].strip()
    if league_slug not in LEAGUE_SLUG_TO_ESPN or not event_id.isdigit():
        return None, None
    return league_slug, event_id


def _slugify(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", str(name or "").lower()).strip("-")


def _extract_logo(team_obj: dict[str, Any]) -> str:
    logo = team_obj.get("logo")
    if isinstance(logo, str) and logo:
        return logo
    logos = team_obj.get("logos")
    if isinstance(logos, list):
        for entry in logos:
            if isinstance(entry, dict) and entry.get("href"):
                return str(entry["href"])
    return ""


def _normalize_hex(raw: Any) -> Optional[str]:
    text = str(raw or "").strip().lstrip("#")
    if len(text) == 6 and all(c in "0123456789abcdefABCDEF" for c in text):
        return f"#{text.lower()}"
    return None


def _extract_color(team_obj: dict[str, Any], fallback: str = "#408a71", field: str = "color") -> str:
    return _normalize_hex(team_obj.get(field)) or fallback


def _hex_to_rgb(hex_color: str) -> tuple[int, int, int]:
    cleaned = hex_color.lstrip("#")
    return (int(cleaned[0:2], 16), int(cleaned[2:4], 16), int(cleaned[4:6], 16))


def _color_distance(c1: Optional[str], c2: Optional[str]) -> float:
    """Weighted perceptual RGB (redmean) distance between two #rrggbb colors."""
    n1 = _normalize_hex(c1)
    n2 = _normalize_hex(c2)
    if not n1 or not n2:
        return 999.0
    r1, g1, b1 = _hex_to_rgb(n1)
    r2, g2, b2 = _hex_to_rgb(n2)
    rmean = (r1 + r2) / 2.0
    dr = r1 - r2
    dg = g1 - g2
    db = b1 - b2
    return ((2.0 + rmean / 256.0) * dr * dr + 4.0 * dg * dg + (2.0 + (255.0 - rmean) / 256.0) * db * db) ** 0.5


def _relative_luminance(hex_color: str) -> float:
    r, g, b = _hex_to_rgb(hex_color)
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255.0


def _fetch_match_uniforms(espn_code: str, event_id: str, cache_obj=None) -> dict[str, dict[str, str]]:
    """Fetch actual match-worn uniform kit colors from ESPN Core API.

    Fails silently to {} so match detail responses stay resilient when ESPN
    hasn't published uniform data (e.g. upcoming fixtures) or is slow/down.
    """
    uniform_key = f"espn:soccer:uniforms:{event_id}"
    if cache_obj is not None:
        cached = cache_obj.get(uniform_key)
        if isinstance(cached, dict) and cached:
            return cached

    url = f"{ESPN_CORE_SOCCER}/{espn_code}/events/{event_id}/competitions/{event_id}/competitors"
    try:
        resp = session.get(url)
        if resp.status_code != 200:
            return {}
        data = resp.json()
    except (ProviderUnavailableError, Exception) as e:
        print(f"[ESPN-SOCCER] Uniform fetch error for {espn_code}/{event_id}: {e}")
        return {}

    uniforms: dict[str, dict[str, str]] = {}
    for item in data.get("items") or []:
        if not isinstance(item, dict):
            continue
        side = str(item.get("homeAway") or "").lower()
        if side not in ("home", "away"):
            continue
        uni = item.get("uniform")
        if not isinstance(uni, dict):
            continue
        color = _normalize_hex(uni.get("color"))
        if not color:
            continue
        entry: dict[str, str] = {"color": color}
        uni_type = str(uni.get("type") or "").strip().lower()
        if uni_type:
            entry["type"] = uni_type
        alt_color = _normalize_hex(uni.get("alternateColor"))
        if alt_color:
            entry["alternateColor"] = alt_color
        uniforms[side] = entry
    if uniforms and cache_obj is not None:
        cache_obj.set(uniform_key, uniforms, ttl=UNIFORMS_TTL, swr_ttl=UNIFORMS_SWR)
    return uniforms


def _get_cached_slate_game(cache_obj, league_slug: str, game_id: str) -> Optional[dict[str, Any]]:
    """Lookup cached game summary from the league slate to avoid redundant Core lookups."""
    if cache_obj is None:
        return None
    slate = cache_obj.get(f"espn:soccer:{league_slug}:slate_v1")
    if not isinstance(slate, list):
        return None
    for g in slate:
        if isinstance(g, dict) and g.get("id") == game_id:
            return g
    return None


def _is_cached_upcoming(cache_obj, league_slug: str, game_id: str) -> bool:
    """Check cached league slate to avoid burning a Core API uniforms call pre-kickoff."""
    g = _get_cached_slate_game(cache_obj, league_slug, game_id)
    return bool(g and str(g.get("status") or "").upper() == "UPCOMING")


def _resolve_match_kit_colors(
    home_color: str,
    home_alt: str,
    away_color: str,
    away_alt: str,
    uniforms: Optional[dict[str, dict[str, str]]] = None,
) -> dict[str, str]:
    """Choose match-worn kit colors with away-kit clash fallback."""
    uni = uniforms or {}
    home_uni = uni.get("home") or {}
    away_uni = uni.get("away") or {}

    home_kit = _normalize_hex(home_uni.get("color")) or _normalize_hex(home_color) or "#408a71"
    away_kit = _normalize_hex(away_uni.get("color")) or _normalize_hex(away_color) or "#285a48"
    home_kit_alt = _normalize_hex(home_uni.get("alternateColor")) or _normalize_hex(home_alt) or ""
    away_kit_alt = _normalize_hex(away_uni.get("alternateColor")) or _normalize_hex(away_alt) or ""
    home_kit_type = str(home_uni.get("type") or "home")
    away_kit_type = str(away_uni.get("type") or ("away" if away_uni else "home"))

    # If kits still clash (e.g. missing uniform data on upcoming/mock matches),
    # switch the away side to its alternate/away color.
    if _color_distance(home_kit, away_kit) < KIT_CLASH_DISTANCE_THRESHOLD:
        candidate_alt = _normalize_hex(away_alt) or _normalize_hex(away_uni.get("alternateColor"))
        if candidate_alt and _color_distance(home_kit, candidate_alt) >= KIT_CLASH_DISTANCE_THRESHOLD:
            away_kit = candidate_alt
            away_kit_type = "away"
        else:
            away_kit = "#f8fafc" if _relative_luminance(home_kit) < 0.55 else "#1e293b"
            away_kit_type = "away"

    return {
        "homeKitColor": home_kit,
        "homeKitAltColor": home_kit_alt,
        "homeKitType": home_kit_type,
        "awayKitColor": away_kit,
        "awayKitAltColor": away_kit_alt,
        "awayKitType": away_kit_type,
    }


def _extract_abbr(team_obj: dict[str, Any], display_name: str) -> str:
    abbr = str(team_obj.get("abbreviation") or "").strip().upper()
    if abbr:
        return abbr[:4]
    cleaned = re.sub(r"[^A-Za-z0-9 ]+", " ", display_name or "").strip()
    words = cleaned.split()
    return (words[0][:3] if words else "FC").upper()


def _extract_score_int(raw_score: Any) -> int:
    if raw_score is None or raw_score == "":
        return 0
    if isinstance(raw_score, dict):
        raw_score = raw_score.get("value", raw_score.get("displayValue", 0))
    try:
        return int(float(raw_score))
    except (TypeError, ValueError):
        return 0


def _parse_clock_parts(display_clock: str) -> tuple[Optional[int], int]:
    """Parse ESPN soccer clocks like \"45'+3'\" or \"9'\" -> (minute, added_time)."""
    if not display_clock:
        return None, 0
    m = _CLOCK_PARTS_RE.match(str(display_clock).strip())
    if not m:
        return None, 0
    minute = int(m.group(1))
    added = int(m.group(2)) if m.group(2) else 0
    return minute, added


def _parse_minute_from_clock(display_clock: str) -> Optional[int]:
    minute, _added = _parse_clock_parts(display_clock)
    return minute


def _normalize_status(status_obj: dict[str, Any]) -> tuple[str, Optional[int], Optional[str], str]:
    type_info = status_obj.get("type") or {}
    state = str(type_info.get("state") or "").lower()
    name = str(type_info.get("name") or "").upper()
    short_detail = str(type_info.get("shortDetail") or "").strip()
    display_clock = str(status_obj.get("displayClock") or "").strip()

    if "HALFTIME" in name or short_detail.upper() == "HT":
        return "HT", 45, "HT", "Halftime"
    if state == "in":
        minute = _parse_minute_from_clock(display_clock or short_detail)
        clock = display_clock or short_detail or "LIVE"
        if minute is not None and not clock.endswith("'") and "+" not in clock:
            clock = f"{minute}'"
        return "LIVE", minute, clock, str(type_info.get("description") or "In Progress")
    if state == "post":
        if "POSTPONED" in name or "CANCELED" in name:
            return "POSTPONED", None, short_detail or "PPD", str(type_info.get("description") or "Postponed")
        label = "AET" if "AET" in short_detail.upper() else ("PEN" if "PEN" in short_detail.upper() else "FT")
        return "FINAL", 90, label, str(type_info.get("description") or "Full Time")
    return "UPCOMING", None, None, str(type_info.get("description") or "Scheduled")


def _resolve_team_slug_match(team_name: str, teams_by_slug: Optional[dict[str, dict[str, Any]]]) -> str:
    if not teams_by_slug:
        return _slugify(team_name)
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
        "brighton-hove-albion": "brighton",
        "afc-bournemouth": "bournemouth",
        "nottingham-forest": "nottingham-forest",
        "atletico-madrid": "atletico-madrid",
        "paris-saint-germain": "psg",
        "internazionale": "inter-milan",
        "inter": "inter-milan",
        "ac-milan": "ac-milan",
        "milan": "ac-milan",
        "bayer-leverkusen": "bayer-leverkusen",
        "bayer-04-leverkusen": "bayer-leverkusen",
        "borussia-dortmund": "dortmund",
        "rb-leipzig": "rb-leipzig",
        "eintracht-frankfurt": "eintracht-frankfurt",
        "vfb-stuttgart": "stuttgart",
        "sc-freiburg": "freiburg",
        "as-monaco": "monaco",
        "olympique-de-marseille": "marseille",
        "olympique-lyonnais": "lyon",
        "athletic-club": "athletic-bilbao",
        "real-betis": "real-betis",
        "real-sociedad": "real-sociedad",
    }
    aliased = aliases.get(slug)
    if aliased and aliased in teams_by_slug:
        return aliased
    low = str(team_name or "").lower()
    for tslug, tmeta in teams_by_slug.items():
        if str(tmeta.get("name") or "").lower() == low:
            return tslug
    return slug


def _format_scoreboard_event(
    ev: dict[str, Any],
    league_slug: str,
    teams_by_slug: Optional[dict[str, dict[str, Any]]] = None,
) -> Optional[dict[str, Any]]:
    comps = ev.get("competitions") or []
    if not comps:
        return None
    comp = comps[0]
    competitors = comp.get("competitors") or []
    home_c = next((c for c in competitors if c.get("homeAway") == "home"), None)
    away_c = next((c for c in competitors if c.get("homeAway") == "away"), None)
    if not home_c or not away_c:
        return None

    home_t = home_c.get("team") or {}
    away_t = away_c.get("team") or {}
    home_name = str(home_t.get("displayName") or home_t.get("name") or "Home")
    away_name = str(away_t.get("displayName") or away_t.get("name") or "Away")

    status, minute, clock, status_detail = _normalize_status(ev.get("status") or comp.get("status") or {})
    iso_date = str(ev.get("date") or comp.get("date") or "")
    date_str = iso_date[:10] if len(iso_date) >= 10 else ""

    venue_obj = comp.get("venue") or {}
    venue_name = str(venue_obj.get("fullName") or venue_obj.get("name") or "")

    home_score = None if status == "UPCOMING" else _extract_score_int(home_c.get("score"))
    away_score = None if status == "UPCOMING" else _extract_score_int(away_c.get("score"))

    # Parse quick goals from comp.details (ESPN embeds goal & red card summaries on scoreboard!)
    goals_list = []
    home_id_str = str(home_t.get("id") or "")
    for det in comp.get("details") or []:
        if not isinstance(det, dict) or not det.get("scoringPlay"):
            continue
        det_team_id = str((det.get("team") or {}).get("id") or "")
        side = "home" if det_team_id == home_id_str else "away"
        clock_val = str((det.get("clock") or {}).get("displayValue") or "")
        min_num = _parse_minute_from_clock(clock_val) or 0
        athletes = det.get("athletesInvolved") or []
        scorer_name = str(athletes[0].get("displayName") or athletes[0].get("shortName") or "Goal") if athletes else "Goal"
        ev_type = "own_goal" if det.get("ownGoal") else ("penalty_goal" if det.get("penaltyKick") else "goal")
        goals_list.append({
            "team": side,
            "teamSlug": _resolve_team_slug_match(home_name if side == "home" else away_name, teams_by_slug),
            "scorer": scorer_name,
            "minute": min_num,
            "type": ev_type,
        })

    # Optional season/matchday metadata
    season_obj = ev.get("season") or {}
    season_slug = str(season_obj.get("slug") or "")
    league_label = LEAGUE_NAMES.get(league_slug, league_slug.upper())

    home_color = _extract_color(home_t, "#408a71")
    away_color = _extract_color(away_t, "#285a48")
    home_alt = _extract_color(home_t, "", field="alternateColor")
    away_alt = _extract_color(away_t, "", field="alternateColor")
    kits = _resolve_match_kit_colors(home_color, home_alt, away_color, away_alt)

    return {
        "id": f"{GAME_ID_PREFIX}{league_slug}-{ev.get('id')}",
        "espnId": str(ev.get("id")),
        "dataSource": "espn",
        "league": league_slug,
        "leagueName": league_label,
        "season": season_slug,
        "matchday": str((ev.get("week") or {}).get("text") or ""),
        "status": status,
        "statusDetail": status_detail,
        "minute": minute,
        "clock": clock,
        "date": date_str,
        "isoDate": iso_date,
        "venue": venue_name,
        "referee": "",
        "homeId": home_id_str,
        "home": home_name,
        "homeShort": str(home_t.get("shortDisplayName") or home_name),
        "homeAbbr": _extract_abbr(home_t, home_name),
        "homeSlug": _resolve_team_slug_match(home_name, teams_by_slug),
        "homeLogo": _extract_logo(home_t),
        "homeColor": home_color,
        "homeAltColor": home_alt,
        "homeKitColor": kits["homeKitColor"],
        "homeKitAltColor": kits["homeKitAltColor"],
        "homeKitType": kits["homeKitType"],
        "homeScore": home_score,
        "awayId": str(away_t.get("id") or ""),
        "away": away_name,
        "awayShort": str(away_t.get("shortDisplayName") or away_name),
        "awayAbbr": _extract_abbr(away_t, away_name),
        "awaySlug": _resolve_team_slug_match(away_name, teams_by_slug),
        "awayLogo": _extract_logo(away_t),
        "awayColor": away_color,
        "awayAltColor": away_alt,
        "awayKitColor": kits["awayKitColor"],
        "awayKitAltColor": kits["awayKitAltColor"],
        "awayKitType": kits["awayKitType"],
        "awayScore": away_score,
        "goals": goals_list,
    }


def _fetch_scoreboard_raw(espn_code: str, date_yyyymmdd: Optional[str] = None) -> dict[str, Any]:
    url = f"{ESPN_SITE_SOCCER}/{espn_code}/scoreboard"
    params = {"dates": date_yyyymmdd} if date_yyyymmdd else None
    try:
        resp = session.get(url, params=params)
        if resp.status_code != 200:
            return {}
        return resp.json()
    except (ProviderUnavailableError, Exception) as e:
        print(f"[ESPN-SOCCER] Scoreboard fetch error for {espn_code} ({date_yyyymmdd}): {e}")
        return {}


def _is_any_live(games: Any) -> bool:
    if not isinstance(games, list):
        return False
    return any(str(g.get("status", "")).upper() in ("LIVE", "HT") for g in games if isinstance(g, dict))


def _extract_calendar_dates(raw_scoreboard: dict[str, Any]) -> list[str]:
    """Extract sorted unique YYYY-MM-DD dates from a scoreboard response calendar."""
    cal = (raw_scoreboard.get("leagues") or [{}])[0].get("calendar") or []
    return sorted({str(c)[:10] for c in cal if isinstance(c, str) and len(str(c)) >= 10})


def get_league_calendar_dates(league_slug: str, *, cache_obj=None) -> list[str]:
    """Fetch all scheduled matchday dates (past & future) from ESPN Core calendar/whitelist.

    Essential for UCL, UEL, and UECL where scoreboard `leagues[0].calendar` contains
    stage objects instead of flat date strings.
    """
    slug = league_slug.lower()
    espn_code = LEAGUE_SLUG_TO_ESPN.get(slug)
    if not espn_code:
        return []

    def _compute() -> Optional[list[str]]:
        url = f"{ESPN_CORE_SOCCER}/{espn_code}/calendar/whitelist"
        try:
            resp = session.get(url)
            if resp.status_code != 200:
                return None
            data = resp.json()
        except (ProviderUnavailableError, Exception) as e:
            print(f"[ESPN-SOCCER] Calendar whitelist error for {slug}: {e}")
            return None
        if not isinstance(data, dict):
            return None
        ev_dates = (data.get("eventDate") or {}).get("dates") or []
        if not isinstance(ev_dates, list):
            return None
        dates = sorted({str(d)[:10] for d in ev_dates if isinstance(d, str) and len(str(d)) >= 10})
        return dates or None

    if cache_obj is not None:
        return cache_obj.get_with_swr(
            f"espn:soccer:{slug}:calendar_v1",
            _compute,
            ttl=CALENDAR_TTL,
            swr_ttl=CALENDAR_SWR,
        ) or []
    return _compute() or []


def get_league_matchdays(league_slug: str, *, cache_obj=None) -> dict[str, Any]:
    """Return past & future matchday date clusters for any ESPN soccer competition."""
    slug = league_slug.lower()
    today_iso = datetime.datetime.now(datetime.timezone.utc).date().isoformat()
    cal_dates = get_league_calendar_dates(slug, cache_obj=cache_obj)

    clusters: list[list[str]] = []
    for d_str in cal_dates:
        try:
            d_obj = datetime.date.fromisoformat(d_str)
        except ValueError:
            continue
        if clusters:
            prev_obj = datetime.date.fromisoformat(clusters[-1][-1])
            if (d_obj - prev_obj).days <= 2:
                clusters[-1].append(d_str)
                continue
        clusters.append([d_str])

    matchdays: list[dict[str, Any]] = []
    for idx, dates in enumerate(clusters, start=1):
        start_d, end_d = dates[0], dates[-1]
        if end_d < today_iso:
            status = "past"
        elif start_d > today_iso:
            status = "upcoming"
        else:
            status = "current"
        matchdays.append({
            "matchday": idx,
            "label": f"Matchday {idx}",
            "dates": dates,
            "startDate": start_d,
            "endDate": end_d,
            "status": status,
        })

    return {
        "league": slug,
        "dates": cal_dates,
        "pastDates": [d for d in cal_dates if d < today_iso],
        "futureDates": [d for d in cal_dates if d >= today_iso],
        "matchdays": matchdays,
        "dataSource": "espn",
    }


def get_games_for_dates(
    league_slug: str,
    dates: list[str],
    *,
    cache_obj=None,
    teams_by_slug: Optional[dict[str, dict[str, Any]]] = None,
) -> list[dict[str, Any]]:
    """Fetch and merge scoreboard events across multiple YYYY-MM-DD dates in parallel."""
    clean_dates = sorted({str(d).strip()[:10] for d in dates if d and len(str(d).strip()) >= 10})
    if not clean_dates:
        return []
    events_by_id: dict[str, dict[str, Any]] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=min(5, len(clean_dates))) as pool:
        futures = {
            pool.submit(
                get_league_scoreboard,
                league_slug,
                cache_obj=cache_obj,
                date_str=d,
                teams_by_slug=teams_by_slug,
            ): d
            for d in clean_dates
        }
        for fut in concurrent.futures.as_completed(futures):
            try:
                day_games = fut.result() or []
            except Exception:
                continue
            for g in day_games:
                if isinstance(g, dict) and g.get("id"):
                    events_by_id[g["id"]] = g
    merged = list(events_by_id.values())
    merged.sort(key=lambda g: str(g.get("isoDate") or ""))
    return merged


def get_league_scoreboard(
    league_slug: str,
    *,
    cache_obj=None,
    date_str: Optional[str] = None,
    teams_by_slug: Optional[dict[str, dict[str, Any]]] = None,
) -> list[dict[str, Any]]:
    """
    Fetch real 2026-27 fixtures for a league using ESPN Soccer.
    - When `date_str` (YYYY-MM-DD) is passed: fetches that exact date (cached 25s live / 5m idle / 6h past).
    - When `date_str` is omitted: fetches the default scoreboard, reads `leagues[0].calendar`,
      and pulls the latest 3 past matchday dates + next 2 upcoming matchday dates in parallel
      so EVERY league (EPL, La Liga, Serie A, Bundesliga, Ligue 1, UCL, UEL, UECL) always has
      fresh recent results AND upcoming fixtures!
    """
    slug = league_slug.lower()
    espn_code = LEAGUE_SLUG_TO_ESPN.get(slug)
    if not espn_code:
        return []

    today_iso = datetime.datetime.now(datetime.timezone.utc).date().isoformat()

    if date_str:
        clean_date = date_str.replace("-", "")
        cache_key = f"espn:soccer:{slug}:date:{clean_date}"
        is_past = date_str < today_iso

        def _compute_date():
            raw = _fetch_scoreboard_raw(espn_code, clean_date)
            if not raw:
                return None
            out = []
            for ev in raw.get("events") or []:
                norm = _format_scoreboard_event(ev, slug, teams_by_slug=teams_by_slug)
                if norm:
                    out.append(norm)
            out.sort(key=lambda g: str(g.get("isoDate") or ""))
            return out

        def _date_ttl_resolver(games):
            if _is_any_live(games):
                return SCOREBOARD_LIVE_TTL, SCOREBOARD_LIVE_SWR
            if is_past:
                return PAST_DATE_TTL, PAST_DATE_SWR
            return SCOREBOARD_IDLE_TTL, SCOREBOARD_IDLE_SWR

        if cache_obj is not None:
            return cache_obj.get_with_swr(
                cache_key,
                _compute_date,
                ttl=PAST_DATE_TTL if is_past else SCOREBOARD_IDLE_TTL,
                swr_ttl=PAST_DATE_SWR if is_past else SCOREBOARD_IDLE_SWR,
                ttl_resolver=_date_ttl_resolver,
            ) or []
        return _compute_date()

    # Windowed league slate: default + closest past/upcoming matchdays from ESPN calendar
    cache_key = f"espn:soccer:{slug}:slate_v1"

    def _compute_slate() -> Optional[list[dict[str, Any]]]:
        default_raw = _fetch_scoreboard_raw(espn_code)
        if not default_raw:
            return None
        events_by_id: dict[str, dict[str, Any]] = {}

        for ev in default_raw.get("events") or []:
            norm = _format_scoreboard_event(ev, slug, teams_by_slug=teams_by_slug)
            if norm:
                events_by_id[norm["id"]] = norm

        cal_dates = _extract_calendar_dates(default_raw)
        if not cal_dates:
            cal_dates = get_league_calendar_dates(slug, cache_obj=cache_obj)
        past_dates = [d for d in cal_dates if d <= today_iso][-3:]
        next_dates = [d for d in cal_dates if d > today_iso][:2]
        target_dates = [d for d in past_dates + next_dates if d]

        # Skip dates whose matches are already in default_raw if we already have plenty, else fetch in parallel
        if target_dates:
            with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
                futures = {
                    pool.submit(_fetch_scoreboard_raw, espn_code, d.replace("-", "")): d
                    for d in target_dates
                }
                for fut in concurrent.futures.as_completed(futures):
                    try:
                        raw_day = fut.result()
                    except Exception:
                        continue
                    for ev in raw_day.get("events") or []:
                        norm = _format_scoreboard_event(ev, slug, teams_by_slug=teams_by_slug)
                        if norm:
                            events_by_id[norm["id"]] = norm

        merged = list(events_by_id.values())
        if not merged:
            return None
        merged.sort(key=lambda g: str(g.get("isoDate") or ""))
        return merged

    def _slate_ttl_resolver(games):
        if _is_any_live(games):
            return SCOREBOARD_LIVE_TTL, SCOREBOARD_LIVE_SWR
        return SCOREBOARD_IDLE_TTL, SCOREBOARD_IDLE_SWR

    if cache_obj is not None:
        return cache_obj.get_with_swr(
            cache_key,
            _compute_slate,
            ttl=SCOREBOARD_IDLE_TTL,
            swr_ttl=SCOREBOARD_IDLE_SWR,
            ttl_resolver=_slate_ttl_resolver,
        ) or []
    return _compute_slate()


def _parse_stat_num(raw_val: Any) -> Optional[float | int]:
    if raw_val is None or raw_val == "":
        return None
    cleaned = str(raw_val).replace("%", "").strip()
    if not cleaned:
        return None
    try:
        num = float(cleaned)
        if num.is_integer():
            return int(num)
        return round(num, 2)
    except ValueError:
        return None


def _normalize_boxscore_stats(
    boxscore_obj: dict[str, Any],
    home_team_id: str,
) -> dict[str, dict[str, Any]]:
    teams = boxscore_obj.get("teams") or []
    if not isinstance(teams, list) or len(teams) < 2:
        return {}

    name_map = {
        "possessionpct": ("possession", False),
        "expectedgoals": ("xG", False),
        "expected_goals": ("xG", False),
        "xg": ("xG", False),
        "totalshots": ("shots", False),
        "shotsontarget": ("shotsOnTarget", False),
        "woncorners": ("corners", False),
        "foulscommitted": ("fouls", False),
        "totalpasses": ("passes", False),
        "passpct": ("passAccuracy", True),  # ESPN reports 0.9 for 90%
        "offsides": ("offsides", False),
        "saves": ("saves", False),
        "yellowcards": ("yellowCards", False),
        "redcards": ("redCards", False),
    }

    out: dict[str, dict[str, Any]] = {}
    for team_entry in teams:
        if not isinstance(team_entry, dict):
            continue
        tid = str((team_entry.get("team") or {}).get("id") or "")
        side = "home" if tid == home_team_id else "away"
        for stat in team_entry.get("statistics") or []:
            if not isinstance(stat, dict):
                continue
            key_raw = str(stat.get("name") or "").strip().lower()
            mapped = name_map.get(key_raw)
            if not mapped:
                continue
            dest_key, is_ratio = mapped
            val = _parse_stat_num(stat.get("displayValue"))
            if val is None:
                continue
            if is_ratio and isinstance(val, (int, float)) and val <= 1.0:
                val = round(val * 100)
            out.setdefault(dest_key, {"home": 0, "away": 0})[side] = val
    return out


def _extract_sub_partner(raw_partner: Any) -> Optional[dict[str, Any]]:
    if not isinstance(raw_partner, dict):
        return None
    athlete = raw_partner.get("athlete") if isinstance(raw_partner.get("athlete"), dict) else {}
    raw_pid = athlete.get("id")
    name = str(athlete.get("displayName") or athlete.get("fullName") or "").strip()
    if not name and not raw_pid:
        return None
    return {
        "id": f"espn-p-{raw_pid}" if raw_pid else f"espn-p-{_slugify(name)}",
        "name": name,
        "number": str(raw_partner.get("jersey") or "").strip(),
    }


def _normalize_rosters(
    rosters: Any,
    home_team_id: str,
    away_team_id: str,
) -> dict[str, dict[str, Any]]:
    out = {
        "home": {"formation": "", "starters": [], "bench": []},
        "away": {"formation": "", "starters": [], "bench": []},
    }
    if not isinstance(rosters, list):
        return out

    for team_r in rosters:
        if not isinstance(team_r, dict):
            continue
        ha = str(team_r.get("homeAway") or "").lower()
        tid = str((team_r.get("team") or {}).get("id") or "")
        side = "home" if (ha == "home" or tid == home_team_id) else "away"
        team_id_ref = home_team_id if side == "home" else away_team_id
        starters: list[dict[str, Any]] = []
        bench: list[dict[str, Any]] = []

        for entry in team_r.get("roster") or []:
            if not isinstance(entry, dict):
                continue
            athlete = entry.get("athlete") or {}
            raw_pid = athlete.get("id")
            name = str(athlete.get("displayName") or athlete.get("fullName") or "").strip()
            if not name and not raw_pid:
                continue
            pid = f"espn-p-{raw_pid}" if raw_pid else f"espn-p-{_slugify(name)}"
            pos_obj = entry.get("position") or {}
            pos_raw = str(pos_obj.get("abbreviation") or pos_obj.get("displayName") or "").strip().upper()
            is_starter = bool(entry.get("starter"))
            if pos_raw in ("SUB", "SUBSTITUTE") or (not pos_raw and not is_starter):
                pos = "SUB"
                detailed_pos = "SUB"
            else:
                base_token = pos_raw.split("-", 1)[0]
                pos = _POS_MAP.get(pos_raw) or _POS_MAP.get(base_token) or "MID"
                detailed_pos = pos_raw if pos_raw else pos

            # Pull quick player stats directly from ESPN summary roster payload (instant, zero extra call)
            goals = 0
            assists = 0
            shots = None
            shots_on_target = None
            fouls_committed = None
            fouls_suffered = None
            own_goals = None
            saves = None
            goals_conceded = None
            shots_faced = None
            yellow = 0
            red = 0
            sub_minute: Optional[str] = None
            for st in entry.get("stats") or []:
                sname = str(st.get("name") or "").lower()
                sval = _parse_stat_num(st.get("displayValue") or st.get("value"))
                if sval is None:
                    continue
                ival = int(sval)
                if sname == "totalgoals":
                    goals = ival
                elif sname == "goalassists":
                    assists = ival
                elif sname == "totalshots":
                    shots = ival
                elif sname == "shotsontarget":
                    shots_on_target = ival
                elif sname == "foulscommitted":
                    fouls_committed = ival
                elif sname == "foulssuffered":
                    fouls_suffered = ival
                elif sname == "owngoals":
                    own_goals = ival
                elif sname == "saves":
                    saves = ival
                elif sname == "goalsconceded":
                    goals_conceded = ival
                elif sname == "shotsfaced":
                    shots_faced = ival
                elif sname == "yellowcards" and ival > yellow:
                    yellow = ival
                elif sname == "redcards" and ival > red:
                    red = ival
            for pl in entry.get("plays") or []:
                if not isinstance(pl, dict):
                    continue
                if pl.get("yellowCard"):
                    yellow += 1
                if pl.get("redCard"):
                    red += 1
                if pl.get("substitution") and not sub_minute:
                    clk = str((pl.get("clock") or {}).get("displayValue") or "").strip()
                    if clk:
                        sub_minute = clk

            subbed_in = bool(entry.get("subbedIn"))
            subbed_out = bool(entry.get("subbedOut"))
            subbed_in_for = _extract_sub_partner(entry.get("subbedInFor"))
            subbed_out_for = _extract_sub_partner(entry.get("subbedOutFor"))
            if subbed_in_for and not subbed_in:
                subbed_in = True
            if subbed_out_for and not subbed_out:
                subbed_out = True

            formation_place = entry.get("formationPlace")
            player_row = {
                "id": pid,
                "player_id": pid,
                "name": name or pid,
                "number": entry.get("jersey") or "",
                "position": pos,
                "pos": pos,
                "detailedPos": detailed_pos,
                "formationPlace": str(formation_place).strip() if formation_place not in (None, "", "0", 0) else None,
                "team_id": team_id_ref,
                "is_starter": is_starter,
                "isStarter": is_starter,
                "goals": goals,
                "assists": assists,
                "yellowCards": yellow,
                "redCards": red,
                "subbedIn": subbed_in,
                "subbedOut": subbed_out,
                "subMinute": sub_minute,
                "subbedInFor": subbed_in_for,
                "subbedOutFor": subbed_out_for,
            }
            if shots is not None:
                player_row["shots"] = shots
            if shots_on_target is not None:
                player_row["shotsOnTarget"] = shots_on_target
            if fouls_committed is not None:
                player_row["foulsCommitted"] = fouls_committed
            if fouls_suffered is not None:
                player_row["foulsSuffered"] = fouls_suffered
            if own_goals is not None:
                player_row["ownGoals"] = own_goals
            if saves is not None and (pos == "GK" or saves > 0):
                player_row["saves"] = saves
            if goals_conceded is not None and pos == "GK":
                player_row["goalsConceded"] = goals_conceded
            if shots_faced is not None and pos == "GK":
                player_row["shotsFaced"] = shots_faced
            if is_starter:
                starters.append(player_row)
            else:
                bench.append(player_row)

        out[side] = {
            "formation": str(team_r.get("formation") or ""),
            "starters": starters,
            "bench": bench,
        }
    return out


def _enrich_lineups_from_events(lineups: dict[str, dict[str, Any]], events: list[dict[str, Any]]) -> None:
    """Backfill subbedIn/subbedOut metadata from normalized substitution events when missing."""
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
        sub_min = f"{ev_min}'" if ev_min not in (None, "") else None
        p_in_id = ev.get("playerInId") or ev.get("playerId")
        p_in_name = ev.get("playerIn") or ev.get("player") or ""
        p_out_id = ev.get("playerOutId") or ev.get("assistId")
        p_out_name = ev.get("playerOut") or ev.get("assist") or ""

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


def _normalize_key_events(
    raw_events: Any,
    home_team_id: str,
    away_team_id: str,
    home_abbr: str,
    away_abbr: str,
    home_slug: str,
    away_slug: str,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    if not isinstance(raw_events, list) or not raw_events:
        return [], [], []

    events: list[dict[str, Any]] = []
    goals: list[dict[str, Any]] = []
    cir_events: list[dict[str, Any]] = []
    score_home = 0
    score_away = 0

    for ev in raw_events:
        if not isinstance(ev, dict):
            continue
        type_obj = ev.get("type") or {}
        type_text = str(type_obj.get("text") or "").lower()
        type_slug = str(type_obj.get("type") or "").lower()

        # Skip purely structural noise like kickoff/end period
        if type_slug in ("kickoff", "halftime", "end-regular-time", "start-2nd-half", "end-2nd-half", "end-of-match"):
            continue

        clock_display = str((ev.get("clock") or {}).get("displayValue") or "")
        minute, added_time = _parse_clock_parts(clock_display)
        if minute is None:
            minute = int(((ev.get("clock") or {}).get("value") or 0) / 60)
            added_time = 0

        ev_team_id = str((ev.get("team") or {}).get("id") or "")
        is_home = ev_team_id == home_team_id if ev_team_id else True
        side = "home" if is_home else "away"
        tabbr = home_abbr if is_home else away_abbr
        tslug = home_slug if is_home else away_slug

        participants = ev.get("participants") or []
        p0 = (participants[0].get("athlete") or {}) if len(participants) >= 1 and isinstance(participants[0], dict) else {}
        p1 = (participants[1].get("athlete") or {}) if len(participants) >= 2 and isinstance(participants[1], dict) else {}
        player_name = str(p0.get("displayName") or ev.get("shortText") or "").strip() or "Event"
        player_id = f"espn-p-{p0['id']}" if p0.get("id") else f"espn-p-{_slugify(player_name)}"
        assist_name = str(p1.get("displayName") or "").strip() or None
        assist_id = f"espn-p-{p1['id']}" if p1.get("id") else None

        ev_type = "event"
        detail = str(ev.get("text") or ev.get("shortText") or type_obj.get("text") or "")

        if ev.get("scoringPlay") or "goal" in type_text:
            is_own = "own" in type_text
            is_pen = "penalty" in type_text and "missed" not in type_text
            ev_type = "own_goal" if is_own else ("penalty_goal" if is_pen else "goal")
            if is_home:
                score_home += 1
            else:
                score_away += 1
            detail = f"Assist: {assist_name}" if assist_name else str(ev.get("shortText") or detail)
            goal_entry: dict[str, Any] = {
                "team": side,
                "teamSlug": tslug,
                "scorer": player_name,
                "playerId": player_id,
                "assist": assist_name,
                "assistId": assist_id,
                "minute": minute,
                "type": ev_type,
            }
            if added_time > 0:
                goal_entry["addedTime"] = added_time
            goals.append(goal_entry)
            cir_events.append({
                "minute": minute,
                "type": ev_type,
                "team_id": home_team_id if is_home else away_team_id,
                "player_id": player_id,
                "assist_player_id": assist_id,
                "is_home": is_home,
            })
        elif "red" in type_text or "red-card" in type_slug:
            ev_type = "red_card"
            detail = str(ev.get("shortText") or "Red Card")
            cir_events.append({
                "minute": minute,
                "type": "red_card",
                "team_id": home_team_id if is_home else away_team_id,
                "player_id": player_id,
                "is_home": is_home,
            })
        elif "yellow" in type_text or "yellow-card" in type_slug:
            ev_type = "yellow_card"
            detail = str(ev.get("shortText") or "Yellow Card")
            cir_events.append({
                "minute": minute,
                "type": "yellow_card",
                "team_id": home_team_id if is_home else away_team_id,
                "player_id": player_id,
                "is_home": is_home,
            })
        elif "substitution" in type_text or "sub" in type_slug:
            ev_type = "substitution"
            detail = f"{player_name} on for {assist_name}" if assist_name else str(ev.get("text") or ev.get("shortText") or detail)
        else:
            continue

        ev_obj: dict[str, Any] = {
            "minute": minute,
            "type": ev_type,
            "team": side,
            "teamAbbr": tabbr,
            "teamSlug": tslug,
            "player": player_name,
            "playerId": player_id,
            "assist": assist_name,
            "assistId": assist_id,
            "detail": detail,
            "scoreHome": score_home,
            "scoreAway": score_away,
        }
        if added_time > 0:
            ev_obj["addedTime"] = added_time
        if ev_type == "substitution":
            ev_obj["playerIn"] = player_name
            ev_obj["playerInId"] = player_id
            ev_obj["playerOut"] = assist_name
            ev_obj["playerOutId"] = assist_id
        events.append(ev_obj)

    return events, goals, cir_events


def _has_xg(stats: Any) -> bool:
    if not isinstance(stats, dict):
        return False
    xg = stats.get("xG") if "xG" in stats else stats.get("xg")
    return (
        isinstance(xg, dict)
        and xg.get("home") is not None
        and xg.get("away") is not None
    )


def _extract_core_stat_map(payload: dict[str, Any]) -> dict[str, float]:
    """Flatten ESPN Core competitor statistics into {statName: floatValue}."""
    out: dict[str, float] = {}
    splits = payload.get("splits") if isinstance(payload, dict) else None
    categories = splits.get("categories") if isinstance(splits, dict) else None
    if not isinstance(categories, list):
        return out
    for cat in categories:
        if not isinstance(cat, dict):
            continue
        for st in (cat.get("stats") or []):
            if not isinstance(st, dict):
                continue
            name = st.get("name")
            val = st.get("value")
            if val is None:
                val = st.get("displayValue")
            if not name or val is None:
                continue
            try:
                out[str(name)] = float(val)
            except (TypeError, ValueError):
                continue
    return out


def _extract_competitor_id_from_ref(competitor_obj: Any) -> str:
    if not isinstance(competitor_obj, dict):
        return ""
    ref = str(competitor_obj.get("$ref") or "")
    m = _COMPETITOR_ID_RE.search(ref)
    return m.group(1) if m else str(competitor_obj.get("id") or "")


def _fetch_match_momentum_raw(
    espn_code: str,
    event_id: str,
    cache_obj=None,
) -> tuple[list[dict[str, Any]], bool]:
    """Fetch raw minute-by-minute momentum items from ESPN Core API.

    Returns (items, ok) where `ok` distinguishes an empty 200 response from a
    transient HTTP/network error so we never freeze transient failures.
    """
    momentum_key = f"espn:soccer:momentum:v1:{event_id}"
    if cache_obj is not None:
        cached = cache_obj.get_fresh(momentum_key)
        if isinstance(cached, list):
            return cached, True

    url = f"{ESPN_CORE_SOCCER}/{espn_code}/events/{event_id}/competitions/{event_id}/momentum"
    try:
        resp = session.get(url, params={"limit": MOMENTUM_URL_LIMIT})
        if resp.status_code != 200:
            stale = cache_obj.get(momentum_key) if cache_obj is not None else None
            return (stale if isinstance(stale, list) else []), False
        data = resp.json()
    except (ProviderUnavailableError, Exception) as e:
        print(f"[ESPN-SOCCER] Momentum fetch error for {espn_code}/{event_id}: {e}")
        stale = cache_obj.get(momentum_key) if cache_obj is not None else None
        return (stale if isinstance(stale, list) else []), False

    raw_items = data.get("items") if isinstance(data, dict) else None
    if not isinstance(raw_items, list):
        return [], True

    compact: list[dict[str, Any]] = []
    for item in raw_items:
        if not isinstance(item, dict):
            continue
        display_clock = str(item.get("displayClock") or "").strip()
        minute, added_time = _parse_clock_parts(display_clock)
        if minute is None:
            raw_clk = item.get("clock")
            try:
                minute = int(round(float(raw_clk) / 60.0)) if raw_clk is not None else None
            except (TypeError, ValueError):
                minute = None
            raw_added = item.get("addedClock")
            try:
                added_time = int(round(float(raw_added) / 60.0)) if raw_added else 0
            except (TypeError, ValueError):
                added_time = 0
        if minute is None:
            continue
        if not display_clock:
            display_clock = f"{minute}'+{added_time}'" if added_time > 0 else f"{minute}'"
        try:
            period = int(item.get("period") or (2 if minute > 45 else 1))
        except (TypeError, ValueError):
            period = 2 if minute > 45 else 1
        try:
            prob = max(0.0, float(item.get("probability") or 0.0))
        except (TypeError, ValueError):
            prob = 0.0
        comp_id = _extract_competitor_id_from_ref(item.get("competitor"))
        if not comp_id:
            continue
        compact.append({
            "minute": minute,
            "addedTime": added_time,
            "period": period,
            "clock": display_clock,
            "competitorId": comp_id,
            "prob": round(prob, 5),
        })

    if cache_obj is not None:
        if compact:
            cache_obj.set(momentum_key, compact, ttl=MOMENTUM_LIVE_TTL, swr_ttl=MOMENTUM_LIVE_SWR)
        else:
            cache_obj.set(momentum_key, [], ttl=MOMENTUM_EMPTY_TTL, swr_ttl=MOMENTUM_EMPTY_SWR)
    return compact, True


def _normalize_momentum(
    raw_items: Any,
    home_team_id: str,
    away_team_id: str,
) -> list[dict[str, Any]]:
    """Convert raw ESPN momentum entries into signed home(+)/away(-) chart points."""
    if not isinstance(raw_items, list) or not raw_items:
        return []
    home_id_str = str(home_team_id or "")
    away_id_str = str(away_team_id or "")
    points: list[dict[str, Any]] = []
    for item in raw_items:
        if not isinstance(item, dict):
            continue
        comp_id = str(item.get("competitorId") or "")
        if comp_id == home_id_str:
            side = "home"
            sign = 1.0
        elif comp_id == away_id_str:
            side = "away"
            sign = -1.0
        else:
            continue
        try:
            prob = max(0.0, float(item.get("prob") or 0.0))
        except (TypeError, ValueError):
            prob = 0.0
        magnitude = min(100.0, (prob / MOMENTUM_PROB_CAP) * 100.0) if MOMENTUM_PROB_CAP > 0 else 0.0
        value = round(sign * magnitude, 1)
        minute = int(item.get("minute") or 0)
        added_time = int(item.get("addedTime") or 0)
        period = int(item.get("period") or (2 if minute > 45 else 1))
        point: dict[str, Any] = {
            "minute": minute,
            "period": period,
            "clock": str(item.get("clock") or f"{minute}'"),
            "team": side,
            "value": value,
            "prob": round(prob, 5),
        }
        if added_time > 0:
            point["addedTime"] = added_time
        points.append(point)

    points.sort(key=lambda pt: (pt["period"], pt["minute"], pt.get("addedTime", 0)))
    return points


def _fetch_core_match_advanced_stats(
    espn_code: str,
    event_id: str,
    home_id: str,
    away_id: str,
) -> dict[str, dict[str, Any]]:
    """Fetch real xG (and big chances) from ESPN Core competitor statistics."""
    if not espn_code or not event_id or not home_id or not away_id:
        return {}

    def _fetch_one(team_id: str) -> dict[str, float]:
        url = (
            f"{ESPN_CORE_SOCCER}/{espn_code}/events/{event_id}"
            f"/competitions/{event_id}/competitors/{team_id}/statistics"
        )
        try:
            resp = session.get(url)
            if resp.status_code != 200:
                return {}
            return _extract_core_stat_map(resp.json())
        except (ProviderUnavailableError, Exception):
            return {}

    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        fut_h = pool.submit(_fetch_one, home_id)
        fut_a = pool.submit(_fetch_one, away_id)
        home_map = fut_h.result()
        away_map = fut_a.result()

    extra: dict[str, dict[str, Any]] = {}
    if "expectedGoals" in home_map and "expectedGoals" in away_map:
        extra["xG"] = {
            "home": round(home_map["expectedGoals"], 2),
            "away": round(away_map["expectedGoals"], 2),
        }
    if "bigChanceCreated" in home_map and "bigChanceCreated" in away_map:
        extra["bigChances"] = {
            "home": int(round(home_map["bigChanceCreated"])),
            "away": int(round(away_map["bigChanceCreated"])),
        }
    return extra


def get_game_detail(
    game_id: str,
    *,
    cache_obj=None,
    teams_by_slug: Optional[dict[str, dict[str, Any]]] = None,
) -> Optional[dict[str, Any]]:
    """Fetch full real 2026-27 match summary from ESPN Soccer with immutable final-game cache."""
    league_slug, event_id = parse_espn_game_id(game_id)
    if not league_slug or not event_id:
        return None
    espn_code = LEAGUE_SLUG_TO_ESPN[league_slug]

    final_key = f"espn:soccer:final_game:v5:{game_id}"
    momentum_key = f"espn:soccer:momentum:v1:{event_id}"
    if cache_obj is not None:
        cached_final = cache_obj.get(final_key)
        if cached_final is not None and _has_xg(cached_final.get("stats")):
            if "momentum" in cached_final:
                return cached_final
            # Upgrade legacy cached final matches in place without re-fetching summary/uniforms/xG.
            raw_momentum, mom_ok = _fetch_match_momentum_raw(espn_code, event_id, cache_obj=cache_obj)
            upgraded = dict(cached_final)
            upgraded["momentum"] = _normalize_momentum(
                raw_momentum,
                str(cached_final.get("homeId") or ""),
                str(cached_final.get("awayId") or ""),
            )
            upgraded["momentumSource"] = "espn" if upgraded["momentum"] else ""
            if mom_ok and upgraded["momentum"]:
                cache_obj.set(momentum_key, raw_momentum, ttl=MOMENTUM_FINAL_TTL, swr_ttl=MOMENTUM_FINAL_SWR)
                cache_obj.set(final_key, upgraded, ttl=DETAIL_FINAL_TTL, swr_ttl=DETAIL_FINAL_SWR)
            return upgraded

    def _compute() -> Optional[dict[str, Any]]:
        def _fetch_summary() -> Optional[dict[str, Any]]:
            try:
                resp = session.get(f"{ESPN_SITE_SOCCER}/{espn_code}/summary", params={"event": event_id})
                if resp.status_code != 200:
                    return None
                return resp.json()
            except (ProviderUnavailableError, Exception) as e:
                print(f"[ESPN-SOCCER] Summary fetch error for {game_id}: {e}")
                return None

        uniform_key = f"espn:soccer:uniforms:{event_id}"
        cached_uniforms = cache_obj.get(uniform_key) if cache_obj is not None else None
        has_cached_uniforms = isinstance(cached_uniforms, dict) and bool(cached_uniforms)
        slate_game = _get_cached_slate_game(cache_obj, league_slug, game_id)
        is_upcoming_cached = bool(slate_game and str(slate_game.get("status") or "").upper() == "UPCOMING")
        known_home_id = str((slate_game or {}).get("homeId") or "").strip()
        known_away_id = str((slate_game or {}).get("awayId") or "").strip()
        can_prefetch_core_stats = (
            not is_upcoming_cached
            and known_home_id.isdigit()
            and known_away_id.isdigit()
        )
        skip_uniforms = has_cached_uniforms or is_upcoming_cached
        cached_momentum = cache_obj.get_fresh(momentum_key) if cache_obj is not None else None
        has_cached_momentum = isinstance(cached_momentum, list)
        skip_momentum = has_cached_momentum or is_upcoming_cached
        prefetched_core_stats: Optional[dict[str, dict[str, Any]]] = None

        if skip_uniforms and skip_momentum and not can_prefetch_core_stats:
            raw = _fetch_summary()
            uniforms = cached_uniforms if has_cached_uniforms else {}
            raw_momentum = cached_momentum if has_cached_momentum else []
            momentum_ok = has_cached_momentum or is_upcoming_cached
        else:
            with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
                fut_summary = pool.submit(_fetch_summary)
                fut_uniforms = None if skip_uniforms else pool.submit(_fetch_match_uniforms, espn_code, event_id, cache_obj)
                fut_momentum = None if skip_momentum else pool.submit(_fetch_match_momentum_raw, espn_code, event_id, cache_obj)
                fut_core_stats = (
                    pool.submit(_fetch_core_match_advanced_stats, espn_code, event_id, known_home_id, known_away_id)
                    if can_prefetch_core_stats
                    else None
                )
                raw = fut_summary.result()
                uniforms = (
                    cached_uniforms
                    if has_cached_uniforms
                    else (fut_uniforms.result() if fut_uniforms is not None and raw else {})
                )
                if has_cached_momentum:
                    raw_momentum = cached_momentum
                    momentum_ok = True
                elif fut_momentum is not None and raw:
                    raw_momentum, momentum_ok = fut_momentum.result()
                else:
                    raw_momentum = []
                    momentum_ok = is_upcoming_cached
                if fut_core_stats is not None:
                    try:
                        prefetched_core_stats = fut_core_stats.result() if raw else None
                    except Exception:
                        prefetched_core_stats = None

        if not raw:
            return None

        header = raw.get("header") or {}
        comps = header.get("competitions") or []
        if not comps:
            return None
        comp = comps[0]
        competitors = comp.get("competitors") or []
        home_c = next((c for c in competitors if c.get("homeAway") == "home"), None)
        away_c = next((c for c in competitors if c.get("homeAway") == "away"), None)
        if not home_c or not away_c:
            return None

        home_t = home_c.get("team") or {}
        away_t = away_c.get("team") or {}
        home_id = str(home_t.get("id") or "")
        away_id = str(away_t.get("id") or "")
        home_name = str(home_t.get("displayName") or home_t.get("name") or "Home")
        away_name = str(away_t.get("displayName") or away_t.get("name") or "Away")
        home_abbr = _extract_abbr(home_t, home_name)
        away_abbr = _extract_abbr(away_t, away_name)
        home_slug = _resolve_team_slug_match(home_name, teams_by_slug)
        away_slug = _resolve_team_slug_match(away_name, teams_by_slug)

        status, minute, clock, status_detail = _normalize_status(comp.get("status") or {})
        iso_date = str(comp.get("date") or "")
        date_str = iso_date[:10] if len(iso_date) >= 10 else ""
        home_score = None if status == "UPCOMING" else _extract_score_int(home_c.get("score"))
        away_score = None if status == "UPCOMING" else _extract_score_int(away_c.get("score"))

        game_info = raw.get("gameInfo") or {}
        venue_name = str((game_info.get("venue") or {}).get("fullName") or "")
        officials = game_info.get("officials") or []
        referee = str(officials[0].get("displayName") or "") if officials and isinstance(officials[0], dict) else ""

        events, goals, cir_events = _normalize_key_events(
            raw.get("keyEvents") or [],
            home_id,
            away_id,
            home_abbr,
            away_abbr,
            home_slug,
            away_slug,
        )
        lineups = _normalize_rosters(raw.get("rosters") or [], home_id, away_id)
        _enrich_lineups_from_events(lineups, events)
        stats = _normalize_boxscore_stats(raw.get("boxscore") or {}, home_id)
        if status != "UPCOMING" and ("xG" not in stats or "bigChances" not in stats):
            core_stats = (
                prefetched_core_stats
                if prefetched_core_stats is not None
                and home_id == known_home_id
                and away_id == known_away_id
                else _fetch_core_match_advanced_stats(espn_code, event_id, home_id, away_id)
            )
            for k, v in core_stats.items():
                if k not in stats:
                    stats[k] = v

        home_color = _extract_color(home_t, "#408a71")
        away_color = _extract_color(away_t, "#285a48")
        home_alt = _extract_color(home_t, "", field="alternateColor")
        away_alt = _extract_color(away_t, "", field="alternateColor")
        kits = _resolve_match_kit_colors(home_color, home_alt, away_color, away_alt, uniforms=uniforms)

        momentum = [] if status == "UPCOMING" else _normalize_momentum(raw_momentum, home_id, away_id)
        if status == "FINAL" and raw_momentum and cache_obj is not None:
            cache_obj.set(momentum_key, raw_momentum, ttl=MOMENTUM_FINAL_TTL, swr_ttl=MOMENTUM_FINAL_SWR)

        detail: dict[str, Any] = {
            "id": game_id,
            "espnId": event_id,
            "dataSource": "espn",
            "league": league_slug,
            "leagueName": LEAGUE_NAMES.get(league_slug, league_slug.upper()),
            "matchday": str((header.get("week") or "")),
            "status": status,
            "statusDetail": status_detail,
            "minute": minute,
            "clock": clock,
            "date": date_str,
            "isoDate": iso_date,
            "venue": venue_name,
            "referee": referee,
            "homeId": home_id,
            "home": home_name,
            "homeShort": str(home_t.get("shortDisplayName") or home_name),
            "homeAbbr": home_abbr,
            "homeSlug": home_slug,
            "homeLogo": _extract_logo(home_t),
            "homeColor": home_color,
            "homeAltColor": home_alt,
            "homeKitColor": kits["homeKitColor"],
            "homeKitAltColor": kits["homeKitAltColor"],
            "homeKitType": kits["homeKitType"],
            "homeScore": home_score,
            "awayId": away_id,
            "away": away_name,
            "awayShort": str(away_t.get("shortDisplayName") or away_name),
            "awayAbbr": away_abbr,
            "awaySlug": away_slug,
            "awayLogo": _extract_logo(away_t),
            "awayColor": away_color,
            "awayAltColor": away_alt,
            "awayKitColor": kits["awayKitColor"],
            "awayKitAltColor": kits["awayKitAltColor"],
            "awayKitType": kits["awayKitType"],
            "awayScore": away_score,
            "events": events,
            "goals": goals,
            "lineups": lineups,
            "stats": stats,
            "momentum": momentum,
            "momentumSource": "espn" if momentum else "",
            "cirEvents": cir_events,
        }

        is_stale_final_no_momentum = False
        if status == "FINAL" and momentum_ok and not momentum and date_str:
            try:
                match_age_days = (
                    datetime.datetime.now(datetime.timezone.utc).date()
                    - datetime.date.fromisoformat(date_str)
                ).days
                is_stale_final_no_momentum = match_age_days >= 2
            except ValueError:
                is_stale_final_no_momentum = False

        if status == "FINAL" and _has_xg(stats) and (bool(momentum) or is_stale_final_no_momentum) and cache_obj is not None:
            cache_obj.set(final_key, detail, ttl=DETAIL_FINAL_TTL, swr_ttl=DETAIL_FINAL_SWR)
        if not momentum and not is_stale_final_no_momentum:
            detail["_momentumPending"] = True
        return detail

    def _detail_ttl_resolver(g: Any) -> tuple[int, int]:
        if isinstance(g, dict) and str(g.get("status", "")).upper() == "FINAL":
            if _has_xg(g.get("stats")) and not g.get("_momentumPending"):
                return DETAIL_FINAL_TTL, DETAIL_FINAL_SWR
            return DETAIL_FINAL_NO_XG_TTL, DETAIL_FINAL_NO_XG_SWR
        return DETAIL_LIVE_TTL, DETAIL_LIVE_SWR

    if cache_obj is not None:
        result = cache_obj.get_with_swr(
            f"espn:soccer:game_detail:v5:{game_id}",
            _compute,
            ttl=DETAIL_LIVE_TTL,
            swr_ttl=DETAIL_LIVE_SWR,
            ttl_resolver=_detail_ttl_resolver,
        )
        if isinstance(result, dict) and "_momentumPending" in result:
            cleaned = dict(result)
            cleaned.pop("_momentumPending", None)
            return cleaned
        return result
    result = _compute()
    if isinstance(result, dict):
        result.pop("_momentumPending", None)
    return result


def _infer_zone(description: str) -> str:
    desc = str(description or "").lower()
    if "eliminated" in desc:
        return "eliminated"
    if "relegation" in desc and ("playoff" in desc or "play-off" in desc):
        return "relegation_playoff"
    if "champions league" in desc:
        return "ucl"
    if "round of 16" in desc or "knockout" in desc:
        if "playoff" in desc or "play-off" in desc:
            return "playoff_unseeded" if "unseeded" in desc else "playoff"
        return "r16"
    if "europa league" in desc:
        return "uel"
    if "conference league" in desc:
        return "uecl"
    if "playoff" in desc or "play-off" in desc:
        return "playoff_unseeded" if "unseeded" in desc else "playoff"
    if "relegation" in desc:
        return "relegation"
    return ""


def _sanitize_zone_color(raw_color: Any) -> str:
    """Normalize ESPN note colors (handles malformed values like '##B5E7CE')."""
    if not raw_color:
        return ""
    cleaned = str(raw_color).strip().lstrip("#")
    return _normalize_hex(cleaned) or ""


def _compute_recent_form(
    league_slug: str,
    *,
    cache_obj=None,
    teams_by_slug: Optional[dict[str, dict[str, Any]]] = None,
    max_dates: int = 12,
    form_len: int = 5,
) -> dict[str, list[str]]:
    """Derive recent W/D/L form (up to last 5 finished games) per ESPN teamId.

    ESPN's v2 standings payload does not include a `form` stat, so we compute it
    from the league's recent completed scoreboard dates (cached with standings).
    """
    today_iso = datetime.datetime.now(datetime.timezone.utc).date().isoformat()
    cal_dates = get_league_calendar_dates(league_slug, cache_obj=cache_obj)
    past_dates = [d for d in cal_dates if d <= today_iso][-max_dates:]
    if not past_dates:
        return {}

    games = get_games_for_dates(
        league_slug,
        past_dates,
        cache_obj=cache_obj,
        teams_by_slug=teams_by_slug,
    )
    results_by_team: dict[str, list[str]] = {}
    for g in games:
        if str(g.get("status") or "").upper() != "FINAL":
            continue
        home_id = str(g.get("homeId") or "")
        away_id = str(g.get("awayId") or "")
        hs = g.get("homeScore")
        as_ = g.get("awayScore")
        if hs is None or as_ is None:
            continue
        if hs > as_:
            h_res, a_res = "W", "L"
        elif hs < as_:
            h_res, a_res = "L", "W"
        else:
            h_res = a_res = "D"
        if home_id:
            results_by_team.setdefault(home_id, []).append(h_res)
        if away_id:
            results_by_team.setdefault(away_id, []).append(a_res)

    return {tid: seq[-form_len:] for tid, seq in results_by_team.items()}


def get_standings(
    league_slug: str,
    *,
    cache_obj=None,
    league_meta: Optional[dict[str, Any]] = None,
    teams_by_slug: Optional[dict[str, dict[str, Any]]] = None,
    include_form: bool = True,
) -> Optional[dict[str, Any]]:
    """Fetch real live 2026-27 standings from ESPN Soccer v2 API."""
    slug = league_slug.lower()
    espn_code = LEAGUE_SLUG_TO_ESPN.get(slug)
    if not espn_code:
        return None

    def _compute() -> Optional[dict[str, Any]]:
        try:
            resp = session.get(f"{ESPN_V2_SOCCER}/{espn_code}/standings")
            if resp.status_code != 200:
                return None
            raw = resp.json()
        except (ProviderUnavailableError, Exception) as e:
            print(f"[ESPN-SOCCER] Standings fetch error for {slug}: {e}")
            return None

        children = raw.get("children") or []
        if not children:
            return None
        standings_obj = children[0].get("standings") or {}
        entries = standings_obj.get("entries") or []
        if not entries:
            return None

        zone_color_map: dict[str, str] = {}
        for z in (league_meta or {}).get("zones") or []:
            if isinstance(z, dict) and z.get("key") and z.get("color"):
                norm_c = _sanitize_zone_color(z.get("color"))
                if norm_c:
                    zone_color_map[str(z["key"]).lower()] = norm_c

        form_by_team: dict[str, list[str]] = {}
        if include_form:
            try:
                form_by_team = _compute_recent_form(
                    slug,
                    cache_obj=cache_obj,
                    teams_by_slug=teams_by_slug,
                )
            except Exception as e:
                print(f"[ESPN-SOCCER] Form computation error for {slug}: {e}")

        rows: list[dict[str, Any]] = []
        for idx, entry in enumerate(entries, start=1):
            if not isinstance(entry, dict):
                continue
            team = entry.get("team") or {}
            stats_by_name = {
                str(s.get("name") or ""): s
                for s in (entry.get("stats") or [])
                if isinstance(s, dict) and s.get("name")
            }

            def _stat_int(name: str, default: int = 0) -> int:
                s = stats_by_name.get(name)
                if not s:
                    return default
                try:
                    return int(float(s.get("value", s.get("displayValue", default))))
                except (TypeError, ValueError):
                    return default

            tname = str(team.get("displayName") or team.get("name") or "")
            tid = str(team.get("id") or "")
            note = entry.get("note") or {}
            note_desc = str(note.get("description") or "")
            zone_key = _infer_zone(note_desc)
            zone_color = (
                zone_color_map.get(zone_key)
                or (zone_color_map.get("playoff") if zone_key == "playoff_unseeded" else "")
                or _sanitize_zone_color(note.get("color"))
            )

            rank = _stat_int("rank", idx)
            mp = _stat_int("gamesPlayed", 0)
            w = _stat_int("wins", 0)
            d = _stat_int("ties", 0)
            l = _stat_int("losses", 0)
            gf = _stat_int("pointsFor", 0)
            ga = _stat_int("pointsAgainst", 0)
            gd = _stat_int("pointDifferential", gf - ga)
            pts = _stat_int("points", 3 * w + d)

            rows.append({
                "rank": rank,
                "teamId": tid,
                "teamSlug": _resolve_team_slug_match(tname, teams_by_slug),
                "team": tname,
                "shortName": str(team.get("shortDisplayName") or tname),
                "abbr": _extract_abbr(team, tname),
                "logo": _extract_logo(team),
                "color": (league_meta or {}).get("color") or "#408a71",
                "mp": mp,
                "w": w,
                "d": d,
                "l": l,
                "gf": gf,
                "ga": ga,
                "gd": gd,
                "pts": pts,
                "form": form_by_team.get(tid, []),
                "zone": zone_key,
                "zoneLabel": note_desc,
                "zoneColor": zone_color,
            })

        rows.sort(key=lambda r: r["rank"])
        out_league = dict(league_meta or {"slug": slug, "name": LEAGUE_NAMES.get(slug, slug.upper())})
        season_name = str(standings_obj.get("seasonDisplayName") or "")
        if season_name:
            # e.g. "2026-27 English Premier League" -> "2026-27"
            m = re.match(r"^(\d{4}-\d{2})", season_name.strip())
            if m:
                out_league["season"] = m.group(1)

        return {
            "league": out_league,
            "zones": (league_meta or {}).get("zones") or [],
            "standings": rows,
            "season": out_league.get("season", "2026-27"),
            "dataSource": "espn",
        }

    if cache_obj is not None:
        key = f"espn:soccer:standings:{slug}" if include_form else f"espn:soccer:standings:base:{slug}"
        return cache_obj.get_with_swr(
            key,
            _compute,
            ttl=STANDINGS_TTL,
            swr_ttl=STANDINGS_SWR,
        )
    return _compute()


_PLAYER_STAT_LABEL_OVERRIDES: dict[str, str] = {
    "penaltyKickPct": "Penalty Kick Percentage",
    "shootOutPct": "Penalty Shootout Percentage",
    "partialCleenSheet": "Partial Clean Sheet",
    "attemptsInBox": "Attempts In Box",
    "attemptsOutBox": "Attempts Out Box",
    "shotAssists": "Key Passes (Shot Assists)",
}

_PLAYER_STAT_CATEGORY_ORDER: dict[str, int] = {
    "offensive": 0,
    "defensive": 1,
    "general": 2,
    "goalkeeping": 3,
}

_PLAYER_STAT_CATEGORY_LABELS: dict[str, str] = {
    "offensive": "Offensive",
    "defensive": "Defensive",
    "general": "General",
    "goalkeeping": "Goalkeeping",
}


def parse_espn_player_id(player_id: str) -> Optional[str]:
    """Parse 'espn-p-<athlete_id>' or '<athlete_id>' -> numeric athlete_id."""
    raw = str(player_id or "").strip()
    if raw.lower().startswith("espn-p-"):
        raw = raw[len("espn-p-"):].strip()
    return raw if raw.isdigit() else None


def _format_player_stat_value(name: str, raw_val: Any, display_val: Any) -> str:
    """Format an ESPN Core per-player stat cleanly (fixing ratio Pct and integer floats)."""
    num: Optional[float] = None
    if raw_val is not None and raw_val != "":
        try:
            num = float(raw_val)
        except (TypeError, ValueError):
            num = None

    name_low = str(name or "").lower()
    if num is not None:
        if name_low.endswith("pct"):
            pct = num * 100.0 if -1.0 <= num <= 1.0 else num
            pct_rounded = round(pct, 1)
            if pct_rounded.is_integer():
                return f"{int(pct_rounded)}%"
            return f"{pct_rounded:.1f}%"
        if name_low.startswith("expected"):
            return f"{num:.2f}"
        if num.is_integer():
            return str(int(num))
        if display_val not in (None, ""):
            return str(display_val)
        return f"{round(num, 2):.2f}"

    if display_val not in (None, ""):
        return str(display_val)
    return "—"


def _normalize_player_core_stats(payload: dict[str, Any]) -> dict[str, Any]:
    """Normalize ESPN Core player match statistics into ordered categories with all fields."""
    splits = payload.get("splits") if isinstance(payload, dict) else None
    raw_categories = splits.get("categories") if isinstance(splits, dict) else None
    if not isinstance(raw_categories, list):
        return {
            "categories": [],
            "summary": {},
            "played": False,
            "totalStats": 0,
            "nonZeroCount": 0,
        }

    categories: list[dict[str, Any]] = []
    flat_values: dict[str, Any] = {}
    total_stats = 0
    non_zero_count = 0

    for cat in raw_categories:
        if not isinstance(cat, dict):
            continue
        raw_cat_name = str(cat.get("name") or "").strip()
        cat_key = raw_cat_name.lower() or "other"
        cat_label = _PLAYER_STAT_CATEGORY_LABELS.get(
            cat_key,
            str(cat.get("displayName") or raw_cat_name.title() or "Other"),
        )
        stats_out: list[dict[str, Any]] = []
        cat_non_zero = 0

        for st in cat.get("stats") or []:
            if not isinstance(st, dict):
                continue
            stat_name = str(st.get("name") or "").strip()
            if not stat_name:
                continue
            raw_val = st.get("value")
            display_raw = st.get("displayValue")
            num_val: Optional[float] = None
            if raw_val is not None and raw_val != "":
                try:
                    num_val = float(raw_val)
                except (TypeError, ValueError):
                    num_val = None
            formatted = _format_player_stat_value(stat_name, raw_val, display_raw)
            is_non_zero = num_val is not None and num_val != 0.0
            if is_non_zero:
                cat_non_zero += 1
                non_zero_count += 1
            total_stats += 1

            label = _PLAYER_STAT_LABEL_OVERRIDES.get(
                stat_name,
                str(st.get("displayName") or stat_name),
            )
            stats_out.append({
                "name": stat_name,
                "label": label,
                "value": num_val if num_val is not None else raw_val,
                "displayValue": formatted,
                "isNonZero": is_non_zero,
            })
            if stat_name not in flat_values:
                flat_values[stat_name] = num_val if num_val is not None else raw_val

        if stats_out:
            categories.append({
                "key": cat_key,
                "label": cat_label,
                "nonZeroCount": cat_non_zero,
                "totalCount": len(stats_out),
                "stats": stats_out,
            })

    categories.sort(key=lambda c: _PLAYER_STAT_CATEGORY_ORDER.get(c["key"], 99))

    def _int_or_none(stat_name: str) -> Optional[int]:
        v = flat_values.get(stat_name)
        if isinstance(v, (int, float)):
            return int(round(v))
        return None

    def _float_or_none(stat_name: str, decimals: int = 2) -> Optional[float]:
        v = flat_values.get(stat_name)
        if isinstance(v, (int, float)):
            return round(float(v), decimals)
        return None

    appearances = _int_or_none("appearances") or 0
    minutes = _int_or_none("minutes") or 0
    dnp = _int_or_none("dnp") or 0
    played = (appearances > 0 or minutes > 0) and dnp == 0

    summary = {
        "goals": _int_or_none("totalGoals"),
        "assists": _int_or_none("goalAssists"),
        "xG": _float_or_none("expectedGoals", 2),
        "xA": _float_or_none("expectedAssists", 2),
        "keyPasses": _int_or_none("shotAssists"),
        "shots": _int_or_none("totalShots"),
        "shotsOnTarget": _int_or_none("shotsOnTarget"),
        "minutes": _int_or_none("minutes"),
        "saves": _int_or_none("saves"),
        "goalsConceded": _int_or_none("goalsConceded"),
        "passes": _int_or_none("totalPasses"),
        "accuratePasses": _int_or_none("accuratePasses"),
        "passAccuracy": (
            round(flat_values["passPct"] * 100, 1)
            if isinstance(flat_values.get("passPct"), (int, float))
            and -1.0 <= flat_values["passPct"] <= 1.0
            else _float_or_none("passPct", 1)
        ),
        "touches": _int_or_none("touches"),
        "yellowCards": _int_or_none("yellowCards"),
        "redCards": _int_or_none("redCards"),
        "cleanSheet": _int_or_none("cleanSheet"),
        "goalsPrevented": _float_or_none("goalsPrevented", 2),
        "appearances": appearances,
        "dnp": dnp,
    }

    return {
        "categories": categories,
        "summary": summary,
        "played": played,
        "totalStats": total_stats,
        "nonZeroCount": non_zero_count,
    }


def _find_player_team_id_in_detail(detail: Optional[dict[str, Any]], player_id: str) -> Optional[str]:
    if not isinstance(detail, dict):
        return None
    athlete_id = parse_espn_player_id(player_id)
    if not athlete_id:
        return None
    prefixed = f"espn-p-{athlete_id}"
    lineups = detail.get("lineups") or {}
    for side in ("home", "away"):
        side_data = lineups.get(side) or {}
        if not isinstance(side_data, dict):
            continue
        fallback_tid = str(detail.get(f"{side}Id") or "")
        for group_key in ("starters", "bench"):
            for p in side_data.get(group_key) or []:
                if not isinstance(p, dict):
                    continue
                pid = str(p.get("id") or p.get("player_id") or "")
                if pid == prefixed or parse_espn_player_id(pid) == athlete_id:
                    tid = str(p.get("team_id") or fallback_tid).strip()
                    if tid.isdigit():
                        return tid
    return None


def get_player_match_stats(
    game_id: str,
    player_id: str,
    *,
    team_id: Optional[str] = None,
    cache_obj=None,
    teams_by_slug: Optional[dict[str, dict[str, Any]]] = None,
) -> Optional[dict[str, Any]]:
    """Fetch ALL per-player match statistics from ESPN Core API for a single match."""
    league_slug, event_id = parse_espn_game_id(game_id)
    athlete_id = parse_espn_player_id(player_id)
    if not league_slug or not event_id or not athlete_id:
        return None
    espn_code = LEAGUE_SLUG_TO_ESPN[league_slug]

    detail_status = ""
    if cache_obj is not None:
        cached_final = cache_obj.get(f"espn:soccer:final_game:v5:{game_id}")
        cached_detail = cached_final or cache_obj.get(f"espn:soccer:game_detail:v5:{game_id}")
        if isinstance(cached_detail, dict):
            detail_status = str(cached_detail.get("status") or "").upper()
            if not team_id:
                team_id = _find_player_team_id_in_detail(cached_detail, athlete_id)

    clean_team_id = str(team_id or "").strip()
    if not clean_team_id.isdigit():
        detail = get_game_detail(game_id, cache_obj=cache_obj, teams_by_slug=teams_by_slug)
        if isinstance(detail, dict):
            detail_status = str(detail.get("status") or "").upper()
            clean_team_id = _find_player_team_id_in_detail(detail, athlete_id) or ""
        if not clean_team_id.isdigit():
            return None

    is_final = detail_status in ("FINAL", "FT", "AET", "PEN", "COMPLETED", "FINISHED")
    is_upcoming = detail_status == "UPCOMING"
    if is_upcoming:
        return {
            "gameId": game_id,
            "playerId": f"espn-p-{athlete_id}",
            "teamId": clean_team_id,
            "status": "UPCOMING",
            "dataSource": "espn",
            "categories": [],
            "summary": {},
            "played": False,
            "totalStats": 0,
            "nonZeroCount": 0,
        }

    cache_key = f"espn:soccer:player_stats:v1:{event_id}:{clean_team_id}:{athlete_id}"
    if cache_obj is not None:
        cached_stats = cache_obj.get_fresh(cache_key)
        if isinstance(cached_stats, dict) and cached_stats.get("categories"):
            return cached_stats

    def _compute() -> Optional[dict[str, Any]]:
        url = (
            f"{ESPN_CORE_SOCCER}/{espn_code}/events/{event_id}"
            f"/competitions/{event_id}/competitors/{clean_team_id}"
            f"/roster/{athlete_id}/statistics/0"
        )
        try:
            resp = session.get(url)
            if resp.status_code != 200:
                return None
            raw = resp.json()
        except (ProviderUnavailableError, Exception) as e:
            print(f"[ESPN-SOCCER] Player stats fetch error for {game_id}/{athlete_id}: {e}")
            return None

        if not isinstance(raw, dict):
            return None

        normalized = _normalize_player_core_stats(raw)
        if not normalized["categories"]:
            return None

        return {
            "gameId": game_id,
            "playerId": f"espn-p-{athlete_id}",
            "teamId": clean_team_id,
            "status": detail_status or "",
            "dataSource": "espn",
            **normalized,
        }

    ttl = DETAIL_FINAL_TTL if is_final else DETAIL_LIVE_TTL
    swr_ttl = DETAIL_FINAL_SWR if is_final else DETAIL_LIVE_SWR

    def _ttl_resolver(val: Any) -> tuple[int, int]:
        if is_final and isinstance(val, dict) and val.get("categories"):
            return DETAIL_FINAL_TTL, DETAIL_FINAL_SWR
        return DETAIL_LIVE_TTL, DETAIL_LIVE_SWR

    if cache_obj is not None:
        return cache_obj.get_with_swr(
            cache_key,
            _compute,
            ttl=ttl,
            swr_ttl=swr_ttl,
            ttl_resolver=_ttl_resolver,
        )
    return _compute()


def get_team_players_match_stats(
    game_id: str,
    team_id: str,
    player_ids: list[str],
    *,
    cache_obj=None,
    teams_by_slug: Optional[dict[str, dict[str, Any]]] = None,
) -> dict[str, Any]:
    """Fetch full match stats for multiple players on one team concurrently (for instant modal opens)."""
    league_slug, event_id = parse_espn_game_id(game_id)
    clean_team_id = str(team_id or "").strip()
    if not league_slug or not event_id or not clean_team_id.isdigit():
        return {"gameId": game_id, "teamId": clean_team_id, "status": "", "players": {}}

    clean_ids: list[str] = []
    seen: set[str] = set()
    for raw_pid in player_ids[:25]:
        aid = parse_espn_player_id(raw_pid)
        if aid and aid not in seen:
            seen.add(aid)
            clean_ids.append(f"espn-p-{aid}")

    if not clean_ids:
        return {"gameId": game_id, "teamId": clean_team_id, "status": "", "players": {}}

    players_out: dict[str, dict[str, Any]] = {}
    status_out = ""
    with concurrent.futures.ThreadPoolExecutor(max_workers=min(12, len(clean_ids))) as pool:
        futures = {
            pool.submit(
                get_player_match_stats,
                game_id,
                pid,
                team_id=clean_team_id,
                cache_obj=cache_obj,
                teams_by_slug=teams_by_slug,
            ): pid
            for pid in clean_ids
        }
        for fut in concurrent.futures.as_completed(futures):
            pid = futures[fut]
            try:
                res = fut.result()
            except Exception:
                continue
            if isinstance(res, dict) and res.get("categories"):
                players_out[pid] = res
                if not status_out and res.get("status"):
                    status_out = str(res["status"])

    return {
        "gameId": game_id,
        "teamId": clean_team_id,
        "status": status_out,
        "dataSource": "espn",
        "players": players_out,
    }
