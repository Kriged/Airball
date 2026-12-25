"""
Mock Football Adapter (CIR v1.0 Integrated)
Serves local JSON datasets from backend/data/football/ through modular loaders
so a live API provider can be swapped in cleanly later.

Datasets:
- leagues.json   : { domestic: [...], europe: [...] }
- teams.json     : [...] (indexed by slug and id)
- standings.json : { <league_slug>: { league, zones, standings } | [...] }
- players.json   : [...] (indexed by id and team)
- games.json     : [...] (dynamically hydrated with live UTC dates from dayOffset/kickoffUtc)
"""
from __future__ import annotations

import concurrent.futures
import copy
import datetime
import json
import os
import re
import threading
import zoneinfo
from typing import Any, Optional

from flask import jsonify, request

from backend.adapters import apisports_football, espn_soccer
from backend.cir_engine.adapter import football_event_to_events, normalize_football_role
from backend.cir_engine.engine import MatchRatingEngine
from backend.cir_engine.math_core import load_profile
from backend.cir_engine.registry import cir_registry
from backend.core.security import SAFE_SLUG_REGEX

DATA_DIR = os.path.join(os.path.dirname(os.path.dirname(__file__)), 'data', 'football')

_SUPPORTED_DATA_FILES = (
    'leagues.json',
    'teams.json',
    'standings.json',
    'players.json',
    'games.json',
)

_EUROPEAN_LEAGUE_SLUGS = ('ucl', 'uel', 'uecl')

_LIVE_STATUSES = frozenset({'LIVE', 'HT', 'HALFTIME', 'IN_PROGRESS', 'ET', 'PEN'})
_FINAL_STATUSES = frozenset({'FINAL', 'COMPLETED', 'FT', 'AET', 'FINISHED'})
_UPCOMING_STATUSES = frozenset({'UPCOMING', 'SCHEDULED', 'PRE', 'NOT_STARTED', 'NS'})

_STATUS_CANONICAL_MAP = {
    **{s: 'LIVE' for s in _LIVE_STATUSES},
    **{s: 'FINAL' for s in _FINAL_STATUSES},
    **{s: 'UPCOMING' for s in _UPCOMING_STATUSES},
}

_ISO_DATE_RE = re.compile(r'^(\d{4})-?(\d{2})-?(\d{2})$')
_KICKOFF_RE = re.compile(r'^(\d{1,2}):(\d{2})(?::(\d{2}))?Z?$', re.IGNORECASE)

_FINAL_SNAPSHOT_TOKENS = frozenset({'FT', 'AET', 'PEN', 'FINAL', 'COMPLETED', 'FINISHED'})
_CIR_FINAL_TTL = 604800       # 7 day soft
_CIR_FINAL_SWR = 2592000      # 30 day hard
_CIR_LIVE_TTL = 25
_CIR_LIVE_SWR = 300
_CIR_UPCOMING_TTL = 300
_CIR_UPCOMING_SWR = 1800

_CIR_PLAYER_FIELDS = (
    'rating',
    'delta',
    'z_score',
    'is_provisional',
    'has_participated',
    'minutes_played',
    'breakdown',
)

# Thread-safe in-memory data store and snapshot cache
_DATA_LOCK = threading.RLock()
_DATA_MTIMES: dict[str, float] = {}
_DATA_VERSION = 0
_CIR_SNAPSHOT_CACHE: dict[tuple[str, int], dict[str, Any]] = {}
_FOOTBALL_PROFILE: Optional[dict[str, Any]] = None

LEAGUES: dict[str, list[dict[str, Any]]] = {'domestic': [], 'europe': []}
LEAGUES_BY_SLUG: dict[str, dict[str, Any]] = {}
TEAMS: list[dict[str, Any]] = []
TEAMS_BY_SLUG: dict[str, dict[str, Any]] = {}
TEAMS_BY_ID: dict[str, dict[str, Any]] = {}
STANDINGS: dict[str, dict[str, Any]] = {}
PLAYERS: list[dict[str, Any]] = []
PLAYERS_BY_ID: dict[str, dict[str, Any]] = {}
PLAYERS_BY_TEAM: dict[str, list[dict[str, Any]]] = {}
GAMES: list[dict[str, Any]] = []
GAMES_BY_ID: dict[str, dict[str, Any]] = {}


# ---------------------------------------------------------------------------
# MODULAR DATA LOADERS (swap these out to plug in a live provider later)
# ---------------------------------------------------------------------------

def _read_json_file(filename: str, default: Any) -> Any:
    path = os.path.join(DATA_DIR, filename)
    if not os.path.isfile(path):
        return default
    try:
        with open(path, 'r', encoding='utf-8') as f:
            return json.load(f)
    except Exception as e:
        print(f"[FOOTBALL] Error loading {filename}: {e}")
        return default


def _current_mtimes() -> dict[str, float]:
    mtimes: dict[str, float] = {}
    for fname in _SUPPORTED_DATA_FILES:
        path = os.path.join(DATA_DIR, fname)
        try:
            mtimes[fname] = os.path.getmtime(path)
        except OSError:
            pass
    return mtimes


def _extract_league_slug(obj: dict[str, Any]) -> str:
    return str(obj.get('slug') or obj.get('id') or '').strip().lower()


def _extract_team_slug(obj: dict[str, Any]) -> str:
    return str(obj.get('slug') or obj.get('id') or '').strip().lower()


def _extract_team_id(obj: dict[str, Any]) -> str:
    return str(obj.get('id') or obj.get('slug') or '').strip()


def _extract_player_id(obj: dict[str, Any]) -> str:
    return str(obj.get('id') or obj.get('player_id') or '').strip()


def _extract_player_team_slug(obj: dict[str, Any]) -> str:
    raw = obj.get('teamSlug') or obj.get('team_slug') or obj.get('teamId') or obj.get('team_id') or obj.get('team')
    if isinstance(raw, dict):
        raw = raw.get('slug') or raw.get('id')
    return str(raw or '').strip().lower()


def _extract_game_id(obj: dict[str, Any]) -> str:
    return str(obj.get('id') or obj.get('match_id') or obj.get('matchId') or '').strip()


def _extract_game_league(obj: dict[str, Any]) -> str:
    raw = obj.get('league') or obj.get('leagueSlug') or obj.get('league_slug') or obj.get('competition')
    if isinstance(raw, dict):
        raw = raw.get('slug') or raw.get('id')
    return str(raw or '').strip().lower()


def load_leagues_data() -> tuple[dict[str, list[dict[str, Any]]], dict[str, dict[str, Any]]]:
    """Load domestic and European league metadata."""
    raw = _read_json_file('leagues.json', {'domestic': [], 'europe': []})
    leagues: dict[str, list[dict[str, Any]]] = {'domestic': [], 'europe': []}

    if isinstance(raw, dict):
        domestic = raw.get('domestic')
        europe = raw.get('europe')
        if isinstance(domestic, list):
            leagues['domestic'] = [l for l in domestic if isinstance(l, dict)]
        if isinstance(europe, list):
            leagues['europe'] = [l for l in europe if isinstance(l, dict)]
    elif isinstance(raw, list):
        for entry in raw:
            if not isinstance(entry, dict):
                continue
            slug = _extract_league_slug(entry)
            category = str(entry.get('category') or entry.get('type') or entry.get('region') or '').lower()
            if category in ('europe', 'european', 'uefa') or slug in _EUROPEAN_LEAGUE_SLUGS:
                leagues['europe'].append(entry)
            else:
                leagues['domestic'].append(entry)

    by_slug: dict[str, dict[str, Any]] = {}
    for bucket in ('domestic', 'europe'):
        for entry in leagues[bucket]:
            slug = _extract_league_slug(entry)
            if slug:
                by_slug[slug] = entry

    return leagues, by_slug


def load_teams_data() -> tuple[list[dict[str, Any]], dict[str, dict[str, Any]], dict[str, dict[str, Any]]]:
    """Load football teams indexed by slug and id."""
    raw = _read_json_file('teams.json', [])
    teams: list[dict[str, Any]] = []
    if isinstance(raw, list):
        teams = [t for t in raw if isinstance(t, dict)]
    elif isinstance(raw, dict):
        for key, val in raw.items():
            if isinstance(val, dict):
                item = dict(val)
                item.setdefault('slug', str(key).lower())
                teams.append(item)

    by_slug: dict[str, dict[str, Any]] = {}
    by_id: dict[str, dict[str, Any]] = {}
    for team in teams:
        slug = _extract_team_slug(team)
        tid = _extract_team_id(team)
        if slug:
            by_slug[slug] = team
        if tid:
            by_id[tid] = team
            by_id[tid.lower()] = team

    return teams, by_slug, by_id


def load_standings_data(leagues_by_slug: dict[str, dict[str, Any]]) -> dict[str, dict[str, Any]]:
    """Load domestic and European standings tables keyed by league slug."""
    raw = _read_json_file('standings.json', {})
    normalized: dict[str, dict[str, Any]] = {}
    if not isinstance(raw, dict):
        return normalized

    for key, val in raw.items():
        slug = str(key).strip().lower()
        if not slug:
            continue
        league_meta = leagues_by_slug.get(slug)
        if isinstance(val, dict):
            rows = val.get('standings')
            if not isinstance(rows, list):
                rows = val.get('rows') if isinstance(val.get('rows'), list) else val.get('table')
            if not isinstance(rows, list):
                rows = []
            zones = val.get('zones')
            if not isinstance(zones, list):
                zones = (league_meta or {}).get('zones') or []
            normalized[slug] = {
                'league': val.get('league') or league_meta or {'slug': slug},
                'zones': zones,
                'standings': [r for r in rows if isinstance(r, dict)],
            }
        elif isinstance(val, list):
            zones = (league_meta or {}).get('zones') or []
            normalized[slug] = {
                'league': league_meta or {'slug': slug},
                'zones': zones,
                'standings': [r for r in val if isinstance(r, dict)],
            }

    return normalized


def load_players_data() -> tuple[list[dict[str, Any]], dict[str, dict[str, Any]], dict[str, list[dict[str, Any]]]]:
    """Load football players indexed by id and team slug."""
    raw = _read_json_file('players.json', [])
    players: list[dict[str, Any]] = []
    if isinstance(raw, list):
        players = [p for p in raw if isinstance(p, dict)]
    elif isinstance(raw, dict):
        for key, val in raw.items():
            if isinstance(val, dict):
                item = dict(val)
                item.setdefault('id', str(key))
                players.append(item)

    by_id: dict[str, dict[str, Any]] = {}
    by_team: dict[str, list[dict[str, Any]]] = {}
    for player in players:
        pid = _extract_player_id(player)
        if pid:
            by_id[pid] = player
        team_slug = _extract_player_team_slug(player)
        if team_slug:
            by_team.setdefault(team_slug, []).append(player)

    return players, by_id, by_team


def load_games_data() -> tuple[list[dict[str, Any]], dict[str, dict[str, Any]]]:
    """Load football fixtures and match records indexed by game id."""
    raw = _read_json_file('games.json', [])
    games: list[dict[str, Any]] = []
    if isinstance(raw, list):
        games = [g for g in raw if isinstance(g, dict)]
    elif isinstance(raw, dict):
        for key, val in raw.items():
            if isinstance(val, dict):
                item = dict(val)
                item.setdefault('id', str(key))
                games.append(item)

    by_id: dict[str, dict[str, Any]] = {}
    for game in games:
        gid = _extract_game_id(game)
        if gid:
            by_id[gid] = game

    return games, by_id


def load_football_data() -> None:
    """Reload all football datasets from disk into memory."""
    global LEAGUES, LEAGUES_BY_SLUG, TEAMS, TEAMS_BY_SLUG, TEAMS_BY_ID
    global STANDINGS, PLAYERS, PLAYERS_BY_ID, PLAYERS_BY_TEAM
    global GAMES, GAMES_BY_ID, _DATA_MTIMES, _DATA_VERSION, _CIR_SNAPSHOT_CACHE

    with _DATA_LOCK:
        leagues, leagues_by_slug = load_leagues_data()
        teams, teams_by_slug, teams_by_id = load_teams_data()
        standings = load_standings_data(leagues_by_slug)
        players, players_by_id, players_by_team = load_players_data()
        games, games_by_id = load_games_data()

        LEAGUES = leagues
        LEAGUES_BY_SLUG = leagues_by_slug
        TEAMS = teams
        TEAMS_BY_SLUG = teams_by_slug
        TEAMS_BY_ID = teams_by_id
        STANDINGS = standings
        PLAYERS = players
        PLAYERS_BY_ID = players_by_id
        PLAYERS_BY_TEAM = players_by_team
        GAMES = games
        GAMES_BY_ID = games_by_id
        _DATA_MTIMES = _current_mtimes()
        _DATA_VERSION += 1
        _CIR_SNAPSHOT_CACHE = {}

    print(
        f"[FOOTBALL] Loaded {len(LEAGUES_BY_SLUG)} leagues, {len(TEAMS)} teams, "
        f"{len(STANDINGS)} tables, {len(PLAYERS)} players, {len(GAMES)} games"
    )


def _ensure_data_loaded() -> None:
    """Lazily load or refresh football JSON datasets if created/updated after import."""
    current = _current_mtimes()
    if not current:
        return
    all_empty = not (LEAGUES_BY_SLUG or TEAMS or STANDINGS or PLAYERS or GAMES)
    if all_empty or current != _DATA_MTIMES:
        load_football_data()


def _get_football_profile() -> dict[str, Any]:
    global _FOOTBALL_PROFILE
    if _FOOTBALL_PROFILE is None:
        _FOOTBALL_PROFILE = load_profile('football')
    return _FOOTBALL_PROFILE


# Load datasets on module import (gracefully handles missing files)
load_football_data()


# ---------------------------------------------------------------------------
# DATE HYDRATION & NORMALIZATION HELPERS
# ---------------------------------------------------------------------------

def _normalize_status(raw_status: Any) -> str:
    token = str(raw_status or '').strip().upper().replace('-', '_').replace(' ', '_')
    return _STATUS_CANONICAL_MAP.get(token, token or 'UPCOMING')


def _is_final_game(game: Optional[dict[str, Any]]) -> bool:
    if not isinstance(game, dict):
        return False
    raw_status = str(game.get('status') or '').strip().upper().replace('-', '_').replace(' ', '_')
    if raw_status in _FINAL_SNAPSHOT_TOKENS:
        return True
    if raw_status != 'LIVE':
        raw_clock = str(game.get('clock') or '').strip().upper()
        if raw_clock in ('FT', 'AET', 'PEN'):
            return True
    return False


def _cir_cache_ttls(game: Optional[dict[str, Any]]) -> tuple[int, int]:
    if _is_final_game(game):
        return _CIR_FINAL_TTL, _CIR_FINAL_SWR
    if _normalize_status((game or {}).get('status')) == 'LIVE':
        return _CIR_LIVE_TTL, _CIR_LIVE_SWR
    return _CIR_UPCOMING_TTL, _CIR_UPCOMING_SWR


def _maybe_update_lkg(cache, key: str, value: Any, ttl: int = 86400, swr_ttl: int = 604800) -> None:
    """Persist LKG only when missing or changed so cache hits never trigger disk writes."""
    if cache is None or not value:
        return
    if cache.get(key) != value:
        cache.set(key, value, ttl=ttl, swr_ttl=swr_ttl)


def _parse_date_param(raw_date: Optional[str]) -> Optional[str]:
    if not raw_date:
        return None
    match = _ISO_DATE_RE.match(raw_date.strip())
    if not match:
        return None
    try:
        d = datetime.date(int(match.group(1)), int(match.group(2)), int(match.group(3)))
        return d.isoformat()
    except ValueError:
        return None


def _today_in_tz(tz_param: Optional[str] = None) -> str:
    if tz_param:
        try:
            return datetime.datetime.now(zoneinfo.ZoneInfo(tz_param)).date().isoformat()
        except Exception:
            pass
    return datetime.datetime.now(datetime.timezone.utc).date().isoformat()


def _parse_kickoff_hhmm(raw_kickoff: Any) -> tuple[int, int]:
    if raw_kickoff is None:
        return 15, 0
    m = _KICKOFF_RE.match(str(raw_kickoff).strip())
    if not m:
        return 15, 0
    hour = max(0, min(23, int(m.group(1))))
    minute = max(0, min(59, int(m.group(2))))
    return hour, minute


def _hydrate_game_dates(game: dict[str, Any], today_utc: Optional[datetime.date] = None) -> dict[str, Any]:
    """Return a copy of game with dynamic date and isoDate computed from dayOffset & kickoffUtc."""
    out = dict(game)
    base_date = today_utc or datetime.datetime.now(datetime.timezone.utc).date()

    day_offset = out.get('dayOffset')
    kickoff_utc = out.get('kickoffUtc')
    if day_offset is not None:
        try:
            offset_days = int(day_offset)
        except (TypeError, ValueError):
            offset_days = 0
        target_date = base_date + datetime.timedelta(days=offset_days)
        hh, mm = _parse_kickoff_hhmm(kickoff_utc)
        date_str = target_date.isoformat()
        out['date'] = date_str
        out['isoDate'] = f"{date_str}T{hh:02d}:{mm:02d}:00Z"
    elif kickoff_utc and out.get('date') and not out.get('isoDate'):
        hh, mm = _parse_kickoff_hhmm(kickoff_utc)
        out['isoDate'] = f"{out['date']}T{hh:02d}:{mm:02d}:00Z"

    return out


def _resolve_game_team_ref(game: dict[str, Any], side: str) -> tuple[str, str]:
    """Return (team_id, team_slug) for 'home' or 'away' side of a game."""
    obj = game.get(side)
    if not isinstance(obj, dict):
        obj = game.get(f'{side}Team') if isinstance(game.get(f'{side}Team'), dict) else {}
    raw_id = (
        obj.get('id')
        or game.get(f'{side}TeamId')
        or game.get(f'{side}_team_id')
        or obj.get('slug')
        or game.get(f'{side}Slug')
        or side
    )
    raw_slug = (
        obj.get('slug')
        or game.get(f'{side}Slug')
        or game.get(f'{side}_team_slug')
        or (str(raw_id) if str(raw_id).lower() in TEAMS_BY_SLUG else '')
    )
    team_id = str(raw_id).strip() if raw_id is not None and str(raw_id).strip() else side
    team_slug = str(raw_slug).strip().lower()
    if not team_slug:
        matched = TEAMS_BY_ID.get(team_id) or TEAMS_BY_ID.get(team_id.lower())
        if matched:
            team_slug = _extract_team_slug(matched)
    return team_id, team_slug


def _game_involves_team(game: dict[str, Any], team_slug: str, team_id: str) -> bool:
    slug_low = team_slug.lower()
    id_low = team_id.lower()
    for side in ('home', 'away'):
        gid, gslug = _resolve_game_team_ref(game, side)
        if gslug == slug_low or gid.lower() == id_low or gid.lower() == slug_low:
            return True
    return False


def _standings_row_matches_team(row: dict[str, Any], team_slug: str, team_id: str, team_name: str) -> bool:
    slug_low = team_slug.lower()
    id_low = team_id.lower()
    name_low = team_name.lower()

    team_field = row.get('team')
    candidates = [
        row.get('teamSlug'),
        row.get('team_slug'),
        row.get('slug'),
        row.get('teamId'),
        row.get('team_id'),
    ]
    if isinstance(team_field, dict):
        candidates.extend([team_field.get('slug'), team_field.get('id'), team_field.get('name')])
    else:
        candidates.append(team_field)

    for cand in candidates:
        if cand is None:
            continue
        val = str(cand).strip().lower()
        if not val:
            continue
        if val in (slug_low, id_low) or (name_low and val == name_low):
            return True
    return False


def _strip_heavy_fields_for_list(game: dict[str, Any]) -> dict[str, Any]:
    """Return a clean game summary suitable for schedule/list endpoints."""
    out = _hydrate_game_dates(game)
    out.pop('cirEvents', None)
    return out


# ---------------------------------------------------------------------------
# CIR v1.0 INTEGRATION
# ---------------------------------------------------------------------------

def _is_manual_football_cir_engine(match_id: str) -> bool:
    """Return True if match_id is tracked by a manually ingested (non-mock-football) engine."""
    engine = cir_registry.get_engine(str(match_id))
    return engine is not None and getattr(engine, '_cir_source', None) != 'mock_football'


def _normalize_lineup_entry(
    raw: dict[str, Any],
    team_id: str,
    is_starter: bool,
) -> Optional[dict[str, Any]]:
    if not isinstance(raw, dict):
        return None
    raw_pid = raw.get('player_id')
    if raw_pid is None:
        raw_pid = raw.get('id')
    if raw_pid is None or not str(raw_pid).strip():
        return None
    pid = str(raw_pid).strip()
    raw_pos = raw.get('role') or raw.get('position') or raw.get('pos')
    role = normalize_football_role(str(raw_pos) if raw_pos is not None else None)
    entry: dict[str, Any] = {
        'player_id': pid,
        'team_id': str(raw.get('team_id') or team_id),
        'role': role,
        'is_starter': bool(is_starter),
    }
    name = raw.get('name') or raw.get('player_name')
    if name is not None:
        entry['name'] = str(name)
    return entry


def _extract_side_lineup(game: dict[str, Any], side: str, team_id: str) -> list[dict[str, Any]]:
    """Extract normalized starter/bench lineup list for 'home' or 'away'."""
    lineups = game.get('lineups')
    raw_side: Any = None
    if isinstance(lineups, dict):
        raw_side = lineups.get(side)
    if raw_side is None:
        raw_side = game.get(f'{side}Lineup') or game.get(f'{side}_lineup')

    entries: list[dict[str, Any]] = []
    if isinstance(raw_side, dict):
        starters = raw_side.get('starters') or raw_side.get('starting') or raw_side.get('xi') or []
        bench = raw_side.get('bench') or raw_side.get('subs') or raw_side.get('substitutes') or []
        if isinstance(starters, list):
            for item in starters:
                norm = _normalize_lineup_entry(item, team_id, True)
                if norm is not None:
                    entries.append(norm)
        if isinstance(bench, list):
            for item in bench:
                norm = _normalize_lineup_entry(item, team_id, False)
                if norm is not None:
                    entries.append(norm)
    elif isinstance(raw_side, list):
        for idx, item in enumerate(raw_side):
            if not isinstance(item, dict):
                continue
            if 'is_starter' in item:
                starter = bool(item['is_starter'])
            elif 'starter' in item:
                starter = bool(item['starter'])
            else:
                starter = idx < 11
            norm = _normalize_lineup_entry(item, team_id, starter)
            if norm is not None:
                entries.append(norm)

    return entries


def _register_event_participants_if_missing(
    engine: MatchRatingEngine,
    nev: Any,
    home_team_id: str,
    away_team_id: str,
) -> None:
    """Safely register players referenced by an event who were not listed in initial lineups."""
    for pid in (nev.primary_player_id, nev.secondary_player_id):
        if not pid:
            continue
        if pid in engine._players:
            continue
        player_meta = PLAYERS_BY_ID.get(pid)
        role = normalize_football_role(
            (player_meta or {}).get('position') or (player_meta or {}).get('pos')
        )
        name = (player_meta or {}).get('name')
        tid = nev.team_id if nev.team_id in (home_team_id, away_team_id) else (
            home_team_id if nev.is_home_team else away_team_id
        )
        engine.register_player(
            player_id=pid,
            team_id=tid,
            role=role,
            is_starter=False,
            name=name,
        )


def _extract_match_end_minute(game: dict[str, Any], engine_clock: float) -> Optional[float]:
    for key in ('minute', 'clockMinute', 'clock_minute', 'elapsed'):
        val = game.get(key)
        if val is not None:
            try:
                num = float(str(val).replace("'", '').split('+')[0].strip())
                if num > engine_clock:
                    return num
                return max(num, engine_clock)
            except (TypeError, ValueError):
                pass
    status = _normalize_status(game.get('status'))
    if status == 'FINAL':
        return max(90.0, engine_clock)
    return None


def _compute_cir_snapshot_from_game(
    mid: str,
    game: dict[str, Any],
    *,
    cache_key: Optional[tuple[str, int]] = None,
) -> Optional[dict[str, Any]]:
    home_team_id, _ = _resolve_game_team_ref(game, 'home')
    away_team_id, _ = _resolve_game_team_ref(game, 'away')
    home_lineup = _extract_side_lineup(game, 'home', home_team_id)
    away_lineup = _extract_side_lineup(game, 'away', away_team_id)

    try:
        profile = _get_football_profile()
    except Exception as e:
        print(f"[FOOTBALL-CIR] Failed to load football calibration profile: {e}")
        return None

    engine = MatchRatingEngine(
        match_id=mid,
        sport='football',
        home_lineup=home_lineup,
        away_lineup=away_lineup,
        profile_dict=profile,
        home_team_id=home_team_id,
        away_team_id=away_team_id,
    )
    engine._cir_source = 'mock_football'  # type: ignore[attr-defined]

    raw_events = game.get('cirEvents')
    if isinstance(raw_events, list):
        for raw_ev in raw_events:
            if not isinstance(raw_ev, dict):
                continue
            try:
                norm_events = football_event_to_events(
                    raw_ev,
                    match_id=mid,
                    home_team_id=home_team_id,
                    away_team_id=away_team_id,
                )
                for nev in norm_events:
                    _register_event_participants_if_missing(engine, nev, home_team_id, away_team_id)
                    engine.process_event(nev)
            except Exception as e:
                print(f"[FOOTBALL-CIR] Skipping malformed event in {mid}: {e}")

    status = _normalize_status(game.get('status'))
    end_minute = _extract_match_end_minute(game, engine._current_clock_minute)
    if status == 'FINAL':
        snapshot = engine.finalize(end_minute=end_minute if end_minute is not None else 90.0)
    elif status == 'LIVE' and end_minute is not None and end_minute > engine._current_clock_minute:
        snapshot = engine.finalize(end_minute=end_minute)
    else:
        snapshot = engine.get_snapshot()

    if cache_key is not None:
        with _DATA_LOCK:
            _CIR_SNAPSHOT_CACHE[cache_key] = copy.deepcopy(snapshot)

    return snapshot


def _fetch_live_game(mid: str, cache=None) -> Optional[dict[str, Any]]:
    if espn_soccer.is_espn_game_id(mid):
        return espn_soccer.get_game_detail(mid, cache_obj=cache, teams_by_slug=TEAMS_BY_SLUG)
    if apisports_football.is_apisports_game_id(mid):
        return apisports_football.get_fixture_detail(mid, cache_obj=cache)
    return None


def _get_or_compute_live_cir_snapshot(
    mid: str,
    game: Optional[dict[str, Any]] = None,
    cache=None,
) -> Optional[dict[str, Any]]:
    """Cache live-provider (ESPN / API-Sports) CIR snapshots in SWR cache without deepcopy."""
    final_cir_key = f'football:cir:snapshot:final:{mid}'
    live_cir_key = f'football:cir:snapshot:{mid}'

    if cache is None:
        target_game = game if game is not None else _fetch_live_game(mid, cache=None)
        if target_game is None:
            return None
        return _compute_cir_snapshot_from_game(mid, target_game, cache_key=None)

    cached_final = cache.get(final_cir_key)
    if cached_final is not None:
        return cached_final

    holder: dict[str, Optional[dict[str, Any]]] = {'game': game}

    def _compute() -> Optional[dict[str, Any]]:
        target_game = holder['game']
        if target_game is None:
            target_game = _fetch_live_game(mid, cache=cache)
            holder['game'] = target_game
        if target_game is None:
            return None
        snap = _compute_cir_snapshot_from_game(mid, target_game, cache_key=None)
        if snap is not None and _is_final_game(target_game):
            cache.set(live_cir_key, snap, ttl=_CIR_FINAL_TTL, swr_ttl=_CIR_FINAL_SWR)
            cache.set(final_cir_key, snap, ttl=_CIR_FINAL_TTL, swr_ttl=_CIR_FINAL_SWR)
        return snap

    if game is not None and _is_final_game(game):
        return cache.get_with_swr(
            final_cir_key,
            _compute,
            ttl=_CIR_FINAL_TTL,
            swr_ttl=_CIR_FINAL_SWR,
        )

    def _resolver(_snap):
        return _cir_cache_ttls(holder['game'])

    ttl, swr_ttl = _cir_cache_ttls(game) if game is not None else (_CIR_LIVE_TTL, _CIR_LIVE_SWR)
    return cache.get_with_swr(
        live_cir_key,
        _compute,
        ttl=ttl,
        swr_ttl=swr_ttl,
        ttl_resolver=_resolver,
    )


def compute_football_cir_snapshot(match_id: str, cache=None) -> Optional[dict[str, Any]]:
    """Compute a real CIR v1.0 RATING_SNAPSHOT for a football match."""
    _ensure_data_loaded()

    mid = str(match_id or '').strip()
    if not mid or not SAFE_SLUG_REGEX.match(mid):
        return None

    if _is_manual_football_cir_engine(mid):
        manual_snapshot = cir_registry.get_snapshot(mid)
        if manual_snapshot is not None:
            return manual_snapshot

    if espn_soccer.is_espn_game_id(mid) or apisports_football.is_apisports_game_id(mid):
        return _get_or_compute_live_cir_snapshot(mid, game=None, cache=cache)

    game = GAMES_BY_ID.get(mid)
    if game is None:
        return None

    cache_key = (mid, _DATA_VERSION)
    with _DATA_LOCK:
        cached = _CIR_SNAPSHOT_CACHE.get(cache_key)
        if cached is not None:
            return copy.deepcopy(cached)

    return _compute_cir_snapshot_from_game(mid, game, cache_key=cache_key)


def _apply_cir_to_player(player_obj: dict[str, Any], ratings_map: dict[str, dict[str, Any]]) -> dict[str, Any]:
    out = dict(player_obj)
    pid = str(out.get('player_id') if out.get('player_id') is not None else out.get('id') or '').strip()
    if pid and pid in ratings_map:
        p_cir = ratings_map[pid]
        for field in _CIR_PLAYER_FIELDS:
            if field in p_cir:
                out[field] = p_cir[field]
    return out


def _hydrate_game_with_cir(game: dict[str, Any], cache=None, *, snapshot: Optional[dict[str, Any]] = None) -> dict[str, Any]:
    """Return a full game detail copy with real CIR v1.0 ratings merged onto lineups."""
    out = copy.deepcopy(_hydrate_game_dates(game))
    gid = _extract_game_id(out)
    if snapshot is None:
        snapshot = compute_football_cir_snapshot(gid, cache=cache)
    if not snapshot:
        return out

    ratings_map = snapshot.get('players') or {}
    if not isinstance(ratings_map, dict):
        ratings_map = {}

    lineups = out.get('lineups')
    if isinstance(lineups, dict):
        for side in ('home', 'away'):
            side_data = lineups.get(side)
            if isinstance(side_data, dict):
                for group_key in ('starters', 'starting', 'xi', 'bench', 'subs', 'substitutes'):
                    group = side_data.get(group_key)
                    if isinstance(group, list):
                        side_data[group_key] = [_apply_cir_to_player(p, ratings_map) for p in group if isinstance(p, dict)]
            elif isinstance(side_data, list):
                lineups[side] = [_apply_cir_to_player(p, ratings_map) for p in side_data if isinstance(p, dict)]

    for flat_key in ('homeLineup', 'awayLineup', 'home_lineup', 'away_lineup'):
        flat = out.get(flat_key)
        if isinstance(flat, list):
            out[flat_key] = [_apply_cir_to_player(p, ratings_map) for p in flat if isinstance(p, dict)]

    out['cirSnapshot'] = snapshot
    return out


def _compute_top_performers(league_slug: str, games: list[dict[str, Any]], cache=None, limit: int = 6) -> list[dict[str, Any]]:
    """Return top-rated players from league LIVE/FINAL games via CIR, with seasonRating fallback."""
    best_by_player: dict[str, dict[str, Any]] = {}

    for raw_game in games:
        status = _normalize_status(raw_game.get('status'))
        if status not in ('LIVE', 'FINAL'):
            continue
        gid = _extract_game_id(raw_game)
        if not gid:
            continue
        snapshot = compute_football_cir_snapshot(gid, cache=cache)
        if not snapshot:
            continue
        players_map = snapshot.get('players') or {}
        game_hydrated = _hydrate_game_dates(raw_game)

        # Build quick lookup from lineup entries for team/position/name enrichment
        lineup_meta: dict[str, dict[str, Any]] = {}
        for side in ('home', 'away'):
            tid, tslug = _resolve_game_team_ref(raw_game, side)
            team_obj = raw_game.get(side) if isinstance(raw_game.get(side), dict) else {}
            team_meta = TEAMS_BY_SLUG.get(tslug) or TEAMS_BY_ID.get(tid) or {}
            team_name = team_obj.get('name') or team_meta.get('name') or tslug
            for entry in _extract_side_lineup(raw_game, side, tid):
                lineup_meta[entry['player_id']] = {
                    'name': entry.get('name'),
                    'position': entry.get('role'),
                    'teamId': tid,
                    'teamSlug': tslug,
                    'teamName': team_name,
                }

        for pid, pdata in players_map.items():
            if not isinstance(pdata, dict) or not pdata.get('has_participated'):
                continue
            rating = float(pdata.get('rating') or 0.0)
            prev = best_by_player.get(pid)
            if prev is not None and prev['rating'] >= rating:
                continue
            meta = PLAYERS_BY_ID.get(pid) or {}
            lmeta = lineup_meta.get(pid) or {}
            tslug = _extract_player_team_slug(meta) or lmeta.get('teamSlug') or ''
            tmeta = TEAMS_BY_SLUG.get(tslug) or {}
            best_by_player[pid] = {
                'id': pid,
                'player_id': pid,
                'name': pdata.get('name') or meta.get('name') or lmeta.get('name') or pid,
                'position': meta.get('position') or lmeta.get('position') or '',
                'teamSlug': tslug,
                'teamName': meta.get('teamName') or lmeta.get('teamName') or tmeta.get('name') or '',
                'matchId': gid,
                'matchDate': game_hydrated.get('date'),
                'matchStatus': status,
                'rating': round(rating, 1),
                'delta': pdata.get('delta', 0.0),
                'z_score': pdata.get('z_score', 0.0),
                'minutes_played': pdata.get('minutes_played', 0.0),
                'is_provisional': pdata.get('is_provisional', False),
                'breakdown': pdata.get('breakdown', {'positive': [], 'negative': []}),
            }

    if best_by_player:
        ranked = sorted(
            best_by_player.values(),
            key=lambda p: (p['rating'], p['z_score'], p['minutes_played']),
            reverse=True,
        )
        return ranked[:limit]

    # Fallback: league's top players by seasonRating
    league_players = [
        p for p in PLAYERS
        if str(p.get('league') or p.get('leagueSlug') or '').strip().lower() == league_slug
    ]
    if not league_players:
        # Match via teams belonging to the league
        league_team_slugs = {
            _extract_team_slug(t)
            for t in TEAMS
            if str(t.get('league') or t.get('leagueSlug') or '').strip().lower() == league_slug
            or league_slug in [str(c).strip().lower() for c in (t.get('competitions') or [])]
        }
        league_players = [p for p in PLAYERS if _extract_player_team_slug(p) in league_team_slugs]

    fallback = sorted(
        league_players,
        key=lambda p: float(p.get('seasonRating') or p.get('rating') or 0.0),
        reverse=True,
    )
    return fallback[:limit]


# ---------------------------------------------------------------------------
# ROUTE REGISTRATION
# ---------------------------------------------------------------------------

def register_routes(app, cache):
    """Register all Football API routes on the Flask app."""

    @app.route('/api/football/leagues')
    def football_leagues():
        _ensure_data_loaded()
        return jsonify({
            'domestic': LEAGUES.get('domestic', []),
            'europe': LEAGUES.get('europe', []),
        })

    @app.route('/api/football/home')
    def football_home():
        _ensure_data_loaded()
        league_slug = (request.args.get('league') or 'epl').strip().lower()
        if not SAFE_SLUG_REGEX.match(league_slug):
            return jsonify({'error': 'Invalid league slug'}), 400

        league_meta = LEAGUES_BY_SLUG.get(league_slug)
        if not league_meta:
            return jsonify({'error': f"League '{league_slug}' not found"}), 404

        def _compute_home():
            today_str = datetime.datetime.now(datetime.timezone.utc).date().isoformat()
            espn_on = espn_soccer.is_live_api_enabled()

            real_league_games: list[dict[str, Any]] = []
            live_standings = None
            if espn_on:
                def _fetch_scoreboard():
                    try:
                        return espn_soccer.get_league_scoreboard(
                            league_slug,
                            cache_obj=cache,
                            teams_by_slug=TEAMS_BY_SLUG,
                        )
                    except Exception as e:
                        print(f"[FOOTBALL] ESPN error on /home for {league_slug}: {e}")
                        return []

                def _fetch_standings():
                    try:
                        return espn_soccer.get_standings(
                            league_slug,
                            cache_obj=cache,
                            league_meta=league_meta,
                            teams_by_slug=TEAMS_BY_SLUG,
                            include_form=False,
                        )
                    except Exception as e:
                        print(f"[FOOTBALL] ESPN standings error for {league_slug}: {e}")
                        return None

                with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
                    fut_games = pool.submit(_fetch_scoreboard)
                    fut_standings = pool.submit(_fetch_standings)
                    real_league_games = fut_games.result() or []
                    if not real_league_games:
                        fut_standings.cancel()
                    else:
                        live_standings = fut_standings.result()

            if espn_on and not real_league_games:
                # Preserve last-known-good live payload instead of replacing real games with mock samples.
                if cache is not None:
                    lkg = cache.get(f'football:espn:home:lkg:{league_slug}')
                    if isinstance(lkg, dict) and lkg.get('dataSource') == 'espn':
                        return lkg
                return None

            raw_league_games = [g for g in GAMES if _extract_game_league(g) == league_slug]

            if real_league_games:
                data_source = 'espn'
                hydrated_summaries = real_league_games
            else:
                data_source = 'mock'
                hydrated_summaries = [_strip_heavy_fields_for_list(g) for g in raw_league_games]

            live_games = [
                g for g in hydrated_summaries
                if _normalize_status(g.get('status')) == 'LIVE'
            ]
            upcoming = sorted(
                [g for g in hydrated_summaries if _normalize_status(g.get('status')) == 'UPCOMING'],
                key=lambda g: str(g.get('isoDate') or ''),
            )
            recent = sorted(
                [g for g in hydrated_summaries if _normalize_status(g.get('status')) == 'FINAL'],
                key=lambda g: str(g.get('isoDate') or ''),
                reverse=True,
            )

            if live_games:
                current = sorted(live_games, key=lambda g: str(g.get('isoDate') or ''))
            else:
                today_active = sorted(
                    [
                        g for g in hydrated_summaries
                        if g.get('date') == today_str and _normalize_status(g.get('status')) != 'FINAL'
                    ],
                    key=lambda g: str(g.get('isoDate') or ''),
                )
                if today_active:
                    current = today_active
                elif real_league_games and recent:
                    # Show latest real 2026-27 finished matchday directly (no empty box!)
                    current = recent[:10]
                else:
                    current = []

            table_entry = live_standings or STANDINGS.get(league_slug) or {}
            mini_standings = (table_entry.get('standings') or [])[:6]
            top_performers = [] if real_league_games else _compute_top_performers(league_slug, raw_league_games, cache=cache, limit=6)

            payload = {
                'league': (live_standings or {}).get('league') or league_meta,
                'leagues': {
                    'domestic': LEAGUES.get('domestic', []),
                    'europe': LEAGUES.get('europe', []),
                },
                'current': current,
                'upcoming': upcoming[:20],
                'recent': recent[:30],
                'miniStandings': mini_standings,
                'standingsSeason': (live_standings or {}).get('season'),
                'standingsSource': (live_standings or {}).get('dataSource', 'mock'),
                'topPerformers': top_performers,
                'dataSource': data_source,
            }
            if data_source == 'espn' and cache is not None and (current or upcoming or recent):
                _maybe_update_lkg(cache, f'football:espn:home:lkg:{league_slug}', payload)
            return payload

        def _build_mock_home_fallback():
            raw_league_games = [g for g in GAMES if _extract_game_league(g) == league_slug]
            hydrated_summaries = [_strip_heavy_fields_for_list(g) for g in raw_league_games]
            today_str = datetime.datetime.now(datetime.timezone.utc).date().isoformat()
            live_games = [g for g in hydrated_summaries if _normalize_status(g.get('status')) == 'LIVE']
            upcoming = sorted(
                [g for g in hydrated_summaries if _normalize_status(g.get('status')) == 'UPCOMING'],
                key=lambda g: str(g.get('isoDate') or ''),
            )
            recent = sorted(
                [g for g in hydrated_summaries if _normalize_status(g.get('status')) == 'FINAL'],
                key=lambda g: str(g.get('isoDate') or ''),
                reverse=True,
            )
            current = sorted(live_games, key=lambda g: str(g.get('isoDate') or '')) if live_games else sorted(
                [g for g in hydrated_summaries if g.get('date') == today_str and _normalize_status(g.get('status')) != 'FINAL'],
                key=lambda g: str(g.get('isoDate') or ''),
            )
            table_entry = STANDINGS.get(league_slug) or {}
            return {
                'league': league_meta,
                'leagues': {
                    'domestic': LEAGUES.get('domestic', []),
                    'europe': LEAGUES.get('europe', []),
                },
                'current': current,
                'upcoming': upcoming[:20],
                'recent': recent[:30],
                'miniStandings': (table_entry.get('standings') or [])[:6],
                'standingsSeason': None,
                'standingsSource': 'mock',
                'topPerformers': _compute_top_performers(league_slug, raw_league_games, cache=cache, limit=6),
                'dataSource': 'mock',
            }

        def _home_ttl_resolver(payload):
            if not isinstance(payload, dict):
                return 60, 300
            if payload.get('dataSource') == 'espn':
                curr = payload.get('current') or []
                if any(_normalize_status(g.get('status')) == 'LIVE' for g in curr):
                    return espn_soccer.SCOREBOARD_LIVE_TTL, espn_soccer.SCOREBOARD_LIVE_SWR
                return espn_soccer.SCOREBOARD_IDLE_TTL, espn_soccer.SCOREBOARD_IDLE_SWR
            return 60, 300

        if espn_soccer.is_live_api_enabled() and cache is not None:
            data = cache.get_with_swr(
                f'football:espn:home:{league_slug}',
                _compute_home,
                ttl=espn_soccer.SCOREBOARD_IDLE_TTL,
                swr_ttl=espn_soccer.SCOREBOARD_IDLE_SWR,
                ttl_resolver=_home_ttl_resolver,
            )
            if data is None:
                data = cache.get(f'football:espn:home:lkg:{league_slug}') or _build_mock_home_fallback()
            return jsonify(data)
        return jsonify(_compute_home())

    @app.route('/api/football/games/today')
    def football_games_today():
        _ensure_data_loaded()
        league_arg = (request.args.get('league') or '').strip().lower()
        if league_arg and not SAFE_SLUG_REGEX.match(league_arg):
            return jsonify({'error': 'Invalid league slug'}), 400

        date_arg = request.args.get('date')
        tz_arg = request.args.get('tz')
        parsed_date = _parse_date_param(date_arg) if date_arg else None
        if date_arg and not parsed_date:
            return jsonify({'error': 'Invalid date format; expected YYYY-MM-DD'}), 400

        status_arg = request.args.get('status')
        norm_status = _normalize_status(status_arg) if status_arg else None
        today_str = _today_in_tz(tz_arg)

        if espn_soccer.is_live_api_enabled():
            target_slug = league_arg if league_arg in espn_soccer.LEAGUE_SLUG_TO_ESPN else 'epl'
            try:
                real_games = espn_soccer.get_league_scoreboard(
                    target_slug,
                    cache_obj=cache,
                    date_str=parsed_date,
                    teams_by_slug=TEAMS_BY_SLUG,
                )
                if real_games:
                    if cache is not None and not parsed_date:
                        _maybe_update_lkg(cache, f'football:espn:games:lkg:{target_slug}', real_games)
                    if norm_status:
                        real_games = [g for g in real_games if _normalize_status(g.get('status')) == norm_status]
                    return jsonify(real_games)
                if cache is not None and not parsed_date:
                    lkg_games = cache.get(f'football:espn:games:lkg:{target_slug}')
                    if lkg_games:
                        if norm_status:
                            lkg_games = [g for g in lkg_games if _normalize_status(g.get('status')) == norm_status]
                        return jsonify(lkg_games)
            except Exception as e:
                print(f"[FOOTBALL] ESPN error on /games/today: {e}")

        candidates = [
            _strip_heavy_fields_for_list(g)
            for g in GAMES
            if not league_arg or _extract_game_league(g) == league_arg
        ]

        if parsed_date:
            filtered = [g for g in candidates if g.get('date') == parsed_date]
        else:
            filtered = [
                g for g in candidates
                if g.get('date') == today_str or _normalize_status(g.get('status')) == 'LIVE'
            ]
            if not filtered:
                filtered = candidates
        if norm_status:
            filtered = [g for g in filtered if _normalize_status(g.get('status')) == norm_status]

        filtered.sort(key=lambda g: str(g.get('isoDate') or ''))
        return jsonify(filtered)

    @app.route('/api/football/games')
    def football_games():
        _ensure_data_loaded()
        league_arg = (request.args.get('league') or '').strip().lower()
        if league_arg and not SAFE_SLUG_REGEX.match(league_arg):
            return jsonify({'error': 'Invalid league slug'}), 400

        date_arg = request.args.get('date')
        parsed_date = _parse_date_param(date_arg) if date_arg else None
        if date_arg and not parsed_date:
            return jsonify({'error': 'Invalid date format; expected YYYY-MM-DD'}), 400

        dates_arg = request.args.get('dates')
        parsed_dates: list[str] = []
        if dates_arg:
            for part in dates_arg.split(','):
                p = _parse_date_param(part.strip())
                if not p:
                    return jsonify({'error': 'Invalid date in dates param; expected YYYY-MM-DD'}), 400
                parsed_dates.append(p)

        status_arg = request.args.get('status')
        norm_status = _normalize_status(status_arg) if status_arg else None

        if espn_soccer.is_live_api_enabled():
            target_slug = league_arg if league_arg in espn_soccer.LEAGUE_SLUG_TO_ESPN else 'epl'
            try:
                if parsed_dates:
                    real_games = espn_soccer.get_games_for_dates(
                        target_slug,
                        parsed_dates,
                        cache_obj=cache,
                        teams_by_slug=TEAMS_BY_SLUG,
                    )
                else:
                    real_games = espn_soccer.get_league_scoreboard(
                        target_slug,
                        cache_obj=cache,
                        date_str=parsed_date,
                        teams_by_slug=TEAMS_BY_SLUG,
                    )
                if real_games:
                    if cache is not None and not parsed_date and not parsed_dates:
                        _maybe_update_lkg(cache, f'football:espn:games:lkg:{target_slug}', real_games)
                    if norm_status:
                        real_games = [g for g in real_games if _normalize_status(g.get('status')) == norm_status]
                    return jsonify(real_games)
                if cache is not None and not parsed_date and not parsed_dates:
                    lkg_games = cache.get(f'football:espn:games:lkg:{target_slug}')
                    if lkg_games:
                        if norm_status:
                            lkg_games = [g for g in lkg_games if _normalize_status(g.get('status')) == norm_status]
                        return jsonify(lkg_games)
            except Exception as e:
                print(f"[FOOTBALL] ESPN error on /games: {e}")

        results = []
        for g in GAMES:
            if league_arg and _extract_game_league(g) != league_arg:
                continue
            hydrated = _strip_heavy_fields_for_list(g)
            if parsed_dates and hydrated.get('date') not in parsed_dates:
                continue
            if parsed_date and hydrated.get('date') != parsed_date:
                continue
            if norm_status and _normalize_status(hydrated.get('status')) != norm_status:
                continue
            results.append(hydrated)

        results.sort(key=lambda g: str(g.get('isoDate') or ''))
        return jsonify(results)

    @app.route('/api/football/matchdays/<league_slug>')
    def football_matchdays(league_slug):
        _ensure_data_loaded()
        slug = str(league_slug or '').strip().lower()
        if not slug or not SAFE_SLUG_REGEX.match(slug):
            return jsonify({'error': 'Invalid league slug'}), 400
        if slug not in LEAGUES_BY_SLUG:
            return jsonify({'error': f"League '{slug}' not found"}), 404

        if espn_soccer.is_live_api_enabled():
            try:
                md = espn_soccer.get_league_matchdays(slug, cache_obj=cache)
                if md and md.get('dates'):
                    return jsonify(md)
            except Exception as e:
                print(f"[FOOTBALL] ESPN matchdays error for {slug}: {e}")

        today_iso = datetime.datetime.now(datetime.timezone.utc).date().isoformat()
        md_map: dict[Any, set[str]] = {}
        for g in GAMES:
            if _extract_game_league(g) != slug:
                continue
            hydrated = _hydrate_game_dates(g)
            d_str = hydrated.get('date')
            if not d_str:
                continue
            md_key = hydrated.get('matchday') or d_str
            md_map.setdefault(md_key, set()).add(d_str)

        all_dates = sorted({d for ds in md_map.values() for d in ds})
        matchdays = []
        for idx, (md_key, dset) in enumerate(sorted(md_map.items(), key=lambda kv: min(kv[1])), start=1):
            dates = sorted(dset)
            start_d, end_d = dates[0], dates[-1]
            status = 'past' if end_d < today_iso else ('upcoming' if start_d > today_iso else 'current')
            label = f"Matchday {md_key}" if str(md_key).isdigit() else str(md_key)
            matchdays.append({
                'matchday': idx,
                'label': label,
                'dates': dates,
                'startDate': start_d,
                'endDate': end_d,
                'status': status,
            })

        return jsonify({
            'league': slug,
            'dates': all_dates,
            'pastDates': [d for d in all_dates if d < today_iso],
            'futureDates': [d for d in all_dates if d >= today_iso],
            'matchdays': matchdays,
            'dataSource': 'mock',
        })

    @app.route('/api/football/games/<game_id>')
    def football_game_detail(game_id):
        _ensure_data_loaded()
        gid = str(game_id or '').strip()
        if not gid or not SAFE_SLUG_REGEX.match(gid):
            return jsonify({'error': 'Invalid game ID'}), 400

        if espn_soccer.is_espn_game_id(gid):
            espn_game = espn_soccer.get_game_detail(gid, cache_obj=cache, teams_by_slug=TEAMS_BY_SLUG)
            if espn_game is None:
                return jsonify({'error': 'Game not found', 'id': gid}), 404
            snapshot = _get_or_compute_live_cir_snapshot(gid, game=espn_game, cache=cache)
            hydrated = _hydrate_game_with_cir(espn_game, cache=cache, snapshot=snapshot)
            hydrated.pop('cirEvents', None)
            resp = jsonify(hydrated)
            if _is_final_game(espn_game):
                resp.headers['X-Airball-Cache-Profile'] = 'final'
            return resp

        if apisports_football.is_apisports_game_id(gid):
            live_game = apisports_football.get_fixture_detail(gid, cache_obj=cache)
            if live_game is None:
                return jsonify({'error': 'Game not found', 'id': gid}), 404
            snapshot = _get_or_compute_live_cir_snapshot(gid, game=live_game, cache=cache)
            hydrated = _hydrate_game_with_cir(live_game, cache=cache, snapshot=snapshot)
            hydrated.pop('cirEvents', None)
            resp = jsonify(hydrated)
            if _is_final_game(live_game):
                resp.headers['X-Airball-Cache-Profile'] = 'final'
            return resp

        game = GAMES_BY_ID.get(gid)
        if game is None:
            return jsonify({'error': 'Game not found', 'id': gid}), 404

        resp = jsonify(_hydrate_game_with_cir(game, cache=cache))
        if _is_final_game(game):
            resp.headers['X-Airball-Cache-Profile'] = 'final'
        return resp

    @app.route('/api/football/games/<game_id>/players/stats')
    def football_players_batch_match_stats(game_id):
        _ensure_data_loaded()
        gid = str(game_id or '').strip()
        if not gid or not SAFE_SLUG_REGEX.match(gid):
            return jsonify({'error': 'Invalid game ID'}), 400

        team_id_param = (request.args.get('team_id') or '').strip()
        if not team_id_param or not team_id_param.isdigit():
            return jsonify({'error': 'Valid numeric team_id is required'}), 400

        ids_param = (request.args.get('ids') or '').strip()
        if not ids_param:
            return jsonify({'error': 'ids query parameter is required'}), 400
        player_ids = [part.strip() for part in ids_param.split(',') if part.strip()]
        if not player_ids or len(player_ids) > 25 or any(not SAFE_SLUG_REGEX.match(p) for p in player_ids):
            return jsonify({'error': 'Invalid ids parameter'}), 400

        if not espn_soccer.is_espn_game_id(gid):
            return jsonify({'error': 'Detailed match stats unavailable for this data source', 'gameId': gid}), 404

        batch = espn_soccer.get_team_players_match_stats(
            gid,
            team_id_param,
            player_ids,
            cache_obj=cache,
            teams_by_slug=TEAMS_BY_SLUG,
        )
        resp = jsonify(batch)
        if str(batch.get('status') or '').upper() in _FINAL_SNAPSHOT_TOKENS:
            resp.headers['X-Airball-Cache-Profile'] = 'final'
        return resp

    @app.route('/api/football/games/<game_id>/players/<player_id>/stats')
    def football_player_match_stats(game_id, player_id):
        _ensure_data_loaded()
        gid = str(game_id or '').strip()
        pid = str(player_id or '').strip()
        if not gid or not SAFE_SLUG_REGEX.match(gid):
            return jsonify({'error': 'Invalid game ID'}), 400
        if not pid or not SAFE_SLUG_REGEX.match(pid):
            return jsonify({'error': 'Invalid player ID'}), 400

        team_id_param = (request.args.get('team_id') or '').strip()
        if team_id_param and not team_id_param.isdigit():
            return jsonify({'error': 'Invalid team_id'}), 400

        if espn_soccer.is_espn_game_id(gid):
            if not espn_soccer.parse_espn_player_id(pid):
                return jsonify({'error': 'Invalid ESPN player ID'}), 400
            stats_payload = espn_soccer.get_player_match_stats(
                gid,
                pid,
                team_id=team_id_param or None,
                cache_obj=cache,
                teams_by_slug=TEAMS_BY_SLUG,
            )
            if stats_payload is None:
                return jsonify({'error': 'Player match stats not found', 'gameId': gid, 'playerId': pid}), 404
            resp = jsonify(stats_payload)
            status_upper = str(stats_payload.get('status') or '').upper()
            if status_upper in _FINAL_SNAPSHOT_TOKENS:
                resp.headers['X-Airball-Cache-Profile'] = 'final'
            return resp

        return jsonify({'error': 'Detailed match stats unavailable for this data source', 'gameId': gid, 'playerId': pid}), 404

    @app.route('/api/football/standings/<league_slug>')
    def football_standings(league_slug):
        _ensure_data_loaded()
        slug = str(league_slug or '').strip().lower()
        if not slug or not SAFE_SLUG_REGEX.match(slug):
            return jsonify({'error': 'Invalid league slug'}), 400

        if espn_soccer.is_live_api_enabled():
            try:
                espn_table = espn_soccer.get_standings(
                    slug,
                    cache_obj=cache,
                    league_meta=LEAGUES_BY_SLUG.get(slug),
                    teams_by_slug=TEAMS_BY_SLUG,
                )
                if espn_table:
                    return jsonify(espn_table)
            except Exception as e:
                print(f"[FOOTBALL] ESPN standings error for {slug}: {e}")

        entry = STANDINGS.get(slug)
        if entry is None:
            return jsonify({'error': 'Standings not found', 'league': slug}), 404

        return jsonify({
            'league': entry.get('league') or LEAGUES_BY_SLUG.get(slug) or {'slug': slug},
            'zones': entry.get('zones', []),
            'standings': entry.get('standings', []),
            'dataSource': 'mock',
        })

    @app.route('/api/football/teams/<team_slug>')
    def football_team_detail(team_slug):
        _ensure_data_loaded()
        slug = str(team_slug or '').strip().lower()
        if not slug or not SAFE_SLUG_REGEX.match(slug):
            return jsonify({'error': 'Invalid team slug'}), 400

        team = TEAMS_BY_SLUG.get(slug) or TEAMS_BY_ID.get(slug)
        if team is None:
            return jsonify({'error': 'Team not found', 'team': slug}), 404

        canonical_slug = _extract_team_slug(team)
        team_id = _extract_team_id(team)
        team_name = str(team.get('name') or '')

        domestic_standing = None
        europe_standing = None
        for lslug, table_entry in STANDINGS.items():
            for row in table_entry.get('standings') or []:
                if _standings_row_matches_team(row, canonical_slug, team_id, team_name):
                    enriched_row = dict(row)
                    enriched_row.setdefault('league', lslug)
                    if lslug in _EUROPEAN_LEAGUE_SLUGS:
                        europe_standing = enriched_row
                    else:
                        domestic_standing = enriched_row
                    break

        squad = [
            p for p in PLAYERS
            if _extract_player_team_slug(p) in (canonical_slug, team_id.lower())
        ]
        schedule = sorted(
            [
                _strip_heavy_fields_for_list(g)
                for g in GAMES
                if _game_involves_team(g, canonical_slug, team_id)
            ],
            key=lambda g: str(g.get('isoDate') or ''),
        )

        return jsonify({
            'team': team,
            'standings': domestic_standing,
            'europeStandings': europe_standing,
            'squad': squad,
            'schedule': schedule,
        })

    @app.route('/api/football/players')
    def football_players():
        _ensure_data_loaded()
        team_arg = (request.args.get('team') or '').strip().lower()
        if team_arg and not SAFE_SLUG_REGEX.match(team_arg):
            return jsonify({'error': 'Invalid team slug'}), 400

        league_arg = (request.args.get('league') or '').strip().lower()
        if league_arg and not SAFE_SLUG_REGEX.match(league_arg):
            return jsonify({'error': 'Invalid league slug'}), 400

        pos_arg = (request.args.get('position') or '').strip().upper()
        norm_pos_arg = normalize_football_role(pos_arg) if pos_arg else ''

        league_team_slugs: set[str] = set()
        if league_arg:
            for t in TEAMS:
                tleague = str(t.get('league') or t.get('leagueSlug') or '').strip().lower()
                comps = [str(c).strip().lower() for c in (t.get('competitions') or [])]
                if tleague == league_arg or league_arg in comps:
                    tslug = _extract_team_slug(t)
                    if tslug:
                        league_team_slugs.add(tslug)

        results = []
        for p in PLAYERS:
            p_team = _extract_player_team_slug(p)
            if team_arg and p_team != team_arg:
                continue
            if league_arg:
                p_league = str(p.get('league') or p.get('leagueSlug') or '').strip().lower()
                if p_league != league_arg and p_team not in league_team_slugs:
                    continue
            if pos_arg:
                raw_p_pos = str(p.get('position') or p.get('pos') or '').strip().upper()
                norm_p_pos = normalize_football_role(raw_p_pos)
                if raw_p_pos != pos_arg and norm_p_pos != pos_arg and (
                    norm_pos_arg == 'DEFAULT' or norm_p_pos != norm_pos_arg
                ):
                    continue
            results.append(p)

        return jsonify(results)

    def prewarm_football():
        _ensure_data_loaded()

    return prewarm_football
