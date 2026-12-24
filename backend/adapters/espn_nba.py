"""
ESPN NBA Adapter
Provides all NBA-specific data fetching logic and route registration.
Extracted from the original monolithic app.py.
"""
import datetime
import re
import threading
import time
from flask import jsonify, request
from backend.core.provider_client import ProviderUnavailableError, session
from backend.core.security import SAFE_SLUG_REGEX
from backend.cir_engine.adapter import hydrate_nba_match_from_summary
from backend.cir_engine.registry import cir_registry
import concurrent.futures


# Lookup table for team abbreviations to hex colors
TEAM_COLORS = {
    'LAL': '#fdb927', 'BOS': '#007a33', 'GSW': '#1d428a', 'PHX': '#e56020',
    'MIL': '#00471b', 'MIA': '#98002e', 'DEN': '#0e2240', 'DAL': '#0053bc',
    'CHI': '#ce1141', 'CLE': '#860038', 'NYK': '#f58426', 'PHI': '#006bb6',
    'OKC': '#007ac1', 'MIN': '#0c2340', 'LAC': '#c8102e', 'NOP': '#0c2340',
    'IND': '#fdbb30', 'ORL': '#0077c0', 'SAC': '#5a2d81', 'MEM': '#5d76a9',
    'HOU': '#ce1141', 'SAS': '#000000', 'BKN': '#000000', 'CHA': '#00788c',
    'DET': '#c8102e', 'POR': '#e03a3e', 'UTA': '#002b5c', 'WAS': '#002b5c',
    'ATL': '#e31837', 'TOR': '#ce1141'
}

# Bidirectional abbreviation mapping: App abbreviation → ESPN abbreviation
APP_TO_ESPN_ABBR = {
    'NYK': 'NY', 'WAS': 'WSH', 'SAS': 'SA',
    'GSW': 'GS', 'UTA': 'UTAH', 'NOP': 'NO'
}
ESPN_TO_APP_ABBR = {v: k for k, v in APP_TO_ESPN_ABBR.items()}

TEAM_IDS = {
    'ATL': '1', 'BOS': '2', 'BKN': '17', 'CHA': '30', 'CHI': '4',
    'CLE': '5', 'DAL': '6', 'DEN': '7', 'DET': '8', 'GSW': '9',
    'HOU': '10', 'IND': '11', 'LAC': '12', 'LAL': '13', 'MEM': '29',
    'MIA': '14', 'MIL': '15', 'MIN': '16', 'NOP': '3', 'NYK': '18',
    'OKC': '25', 'ORL': '19', 'PHI': '20', 'PHX': '21', 'POR': '22',
    'SAC': '23', 'SAS': '24', 'TOR': '28', 'UTA': '26', 'WAS': '27',
}

GAMES_LIST_CACHE_KEY = 'nba:games_list_v3'

# A deliberately small, date-stamped scoreboard snapshot lets the Match Center
# remain useful if ESPN cannot be reached. Live ESPN data always wins; this is
# only used when a requested scoreboard has no cached or upstream response.
_BUNDLED_SCOREBOARD_GAMES = [
    {
        'id': 'bundled-20261022-cle-phi', 'date': '2026-10-22',
        'isoDate': '2026-10-22T23:30:00Z', 'startTime': '2026-10-22T23:30:00Z',
        'home': '76ers', 'away': 'Cavaliers', 'homeAbbr': 'PHI', 'awayAbbr': 'CLE',
        'homeScore': 0, 'awayScore': 0, 'homeColor': TEAM_COLORS['PHI'],
        'awayColor': TEAM_COLORS['CLE'], 'homeLogo': '', 'awayLogo': '',
        'quarter': 'Scheduled', 'time': '7:30 PM ET', 'status': 'UPCOMING',
        'arena': 'Xfinity Mobile Arena', 'stats': None,
        'playByPlay': [], 'boxScore': {'home': [], 'away': []},
    },
    {
        'id': 'bundled-20261022-den-okc', 'date': '2026-10-22',
        'isoDate': '2026-10-23T00:00:00Z', 'startTime': '2026-10-23T00:00:00Z',
        'home': 'Thunder', 'away': 'Nuggets', 'homeAbbr': 'OKC', 'awayAbbr': 'DEN',
        'homeScore': 0, 'awayScore': 0, 'homeColor': TEAM_COLORS['OKC'],
        'awayColor': TEAM_COLORS['DEN'], 'homeLogo': '', 'awayLogo': '',
        'quarter': 'Scheduled', 'time': '8:00 PM ET', 'status': 'UPCOMING',
        'arena': 'Paycom Center', 'stats': None,
        'playByPlay': [], 'boxScore': {'home': [], 'away': []},
    },
    {
        'id': 'bundled-20261023-mil-chi', 'date': '2026-10-23',
        'isoDate': '2026-10-23T23:30:00Z', 'startTime': '2026-10-23T23:30:00Z',
        'home': 'Bulls', 'away': 'Bucks', 'homeAbbr': 'CHI', 'awayAbbr': 'MIL',
        'homeScore': 0, 'awayScore': 0, 'homeColor': TEAM_COLORS['CHI'],
        'awayColor': TEAM_COLORS['MIL'], 'homeLogo': '', 'awayLogo': '',
        'quarter': 'Scheduled', 'time': '7:30 PM ET', 'status': 'UPCOMING',
        'arena': 'United Center', 'stats': None,
        'playByPlay': [], 'boxScore': {'home': [], 'away': []},
    },
    {
        'id': 'bundled-20261023-bos-ny', 'date': '2026-10-24',
        'isoDate': '2026-10-24T00:00:00Z', 'startTime': '2026-10-24T00:00:00Z',
        'home': 'Knicks', 'away': 'Celtics', 'homeAbbr': 'NYK', 'awayAbbr': 'BOS',
        'homeScore': 0, 'awayScore': 0, 'homeColor': TEAM_COLORS['NYK'],
        'awayColor': TEAM_COLORS['BOS'], 'homeLogo': '', 'awayLogo': '',
        'quarter': 'Scheduled', 'time': '8:00 PM ET', 'status': 'UPCOMING',
        'arena': 'Madison Square Garden', 'stats': None,
        'playByPlay': [], 'boxScore': {'home': [], 'away': []},
    },
]

TEAM_FULL_NAMES = {
    'ATL': 'Atlanta Hawks', 'BOS': 'Boston Celtics', 'BKN': 'Brooklyn Nets',
    'CHA': 'Charlotte Hornets', 'CHI': 'Chicago Bulls', 'CLE': 'Cleveland Cavaliers',
    'DAL': 'Dallas Mavericks', 'DEN': 'Denver Nuggets', 'DET': 'Detroit Pistons',
    'GSW': 'Golden State Warriors', 'HOU': 'Houston Rockets', 'IND': 'Indiana Pacers',
    'LAC': 'LA Clippers', 'LAL': 'Los Angeles Lakers', 'MEM': 'Memphis Grizzlies',
    'MIA': 'Miami Heat', 'MIL': 'Milwaukee Bucks', 'MIN': 'Minnesota Timberwolves',
    'NOP': 'New Orleans Pelicans', 'NYK': 'New York Knicks', 'OKC': 'Oklahoma City Thunder',
    'ORL': 'Orlando Magic', 'PHI': 'Philadelphia 76ers', 'PHX': 'Phoenix Suns',
    'POR': 'Portland Trail Blazers', 'SAC': 'Sacramento Kings', 'SAS': 'San Antonio Spurs',
    'TOR': 'Toronto Raptors', 'UTA': 'Utah Jazz', 'WAS': 'Washington Wizards',
}


def normalize_abbr_to_app(espn_abbr):
    return ESPN_TO_APP_ABBR.get(espn_abbr, espn_abbr)


def normalize_abbr_to_espn(app_abbr):
    return APP_TO_ESPN_ABBR.get(app_abbr, app_abbr)


def _extract_score(raw_score):
    """Safely parse ESPN score values (int, str, dict, or None) into an int."""
    if raw_score is None or raw_score == '':
        return 0
    if isinstance(raw_score, dict):
        raw_score = raw_score.get('value', raw_score.get('displayValue', 0))
    try:
        return int(float(raw_score))
    except (TypeError, ValueError):
        return 0


def _safe_int(value, default=0):
    try:
        return int(float(value))
    except (TypeError, ValueError):
        return default


def _safe_float(value, default=None):
    if value is None or value == '' or value == '--':
        return default
    if isinstance(value, dict):
        value = value.get('value', value.get('displayValue'))
        if value is None or value == '' or value == '--':
            return default
    if isinstance(value, str):
        value = value.strip().rstrip('%')
        if not value or value == '--':
            return default
    try:
        num = float(value)
        return num if num == num else default
    except (TypeError, ValueError):
        return default


def _extract_team_season_averages(stat_entries, wins=0, losses=0):
    """Extract team PPG, opponent PPG, and point differential from ESPN stat entries."""
    by_name = {}
    for s in stat_entries or []:
        name = s.get('name')
        if name:
            val = _safe_float(s.get('value'))
            if val is None:
                val = _safe_float(s.get('displayValue'))
            if val is not None:
                by_name[name] = val

    games_played = by_name.get('gamesPlayed')
    if not games_played or games_played <= 0:
        games_played = wins + losses

    ppg = by_name.get('avgPointsFor')
    if ppg is None and games_played > 0 and by_name.get('pointsFor') is not None:
        ppg = by_name['pointsFor'] / games_played

    opp_ppg = by_name.get('avgPointsAgainst')
    if opp_ppg is None and games_played > 0 and by_name.get('pointsAgainst') is not None:
        opp_ppg = by_name['pointsAgainst'] / games_played

    diff = by_name.get('differential')
    if diff is None:
        diff = by_name.get('avgPointDifferential')
    if diff is None:
        diff = by_name.get('pointDifferential')
    if diff is None and ppg is not None and opp_ppg is not None:
        diff = ppg - opp_ppg

    return {
        'ppg': round(ppg, 1) if ppg is not None else None,
        'oppPpg': round(opp_ppg, 1) if opp_ppg is not None else None,
        'diff': round(diff, 1) if diff is not None else None,
    }


def _build_player_stat_line(stats_dict):
    """Normalize an athlete stat dictionary into BFF season averages and shooting splits."""
    if not stats_dict:
        return None
    ppg = _safe_float(stats_dict.get('avgPoints'))
    rpg = _safe_float(stats_dict.get('avgRebounds'))
    apg = _safe_float(stats_dict.get('avgAssists'))
    fg_pct = _safe_float(stats_dict.get('fieldGoalPct', stats_dict.get('fieldGoalsPct')))
    fg3_pct = _safe_float(stats_dict.get('threePointFieldGoalPct', stats_dict.get('threePointPct')))
    ft_pct = _safe_float(stats_dict.get('freeThrowPct', stats_dict.get('freeThrowsPct')))

    if all(v is None for v in (ppg, rpg, apg, fg_pct, fg3_pct, ft_pct)):
        return None

    return {
        'ppg': round(ppg, 1) if ppg is not None else None,
        'rpg': round(rpg, 1) if rpg is not None else None,
        'apg': round(apg, 1) if apg is not None else None,
        'fgPct': round(fg_pct, 1) if fg_pct is not None else None,
        'fg3Pct': round(fg3_pct, 1) if fg3_pct is not None else None,
        'ftPct': round(ft_pct, 1) if ft_pct is not None else None,
    }


def _parse_overview_statistics(stats_node):
    """Parse ESPN athlete overview/statistics structures into a normalized stat line."""
    if not isinstance(stats_node, dict):
        return None

    collected = {}

    def _consume_categories(categories):
        for cat in categories or []:
            if not isinstance(cat, dict):
                continue
            for st in cat.get('stats', []) or []:
                if isinstance(st, dict) and st.get('name'):
                    val = _safe_float(st.get('value'))
                    if val is None:
                        val = _safe_float(st.get('displayValue'))
                    if val is not None:
                        collected[st['name']] = val

    # Shape 1: statistics.splits -> list of split dicts or dict with categories
    splits = stats_node.get('splits')
    if isinstance(splits, list):
        season_split = next(
            (sp for sp in splits if isinstance(sp, dict) and sp.get('type') == 'season'),
            splits[0] if splits else None,
        )
        if isinstance(season_split, dict):
            _consume_categories(season_split.get('categories'))
            if not collected and isinstance(season_split.get('stats'), list) and isinstance(stats_node.get('names'), list):
                names = stats_node['names']
                values = season_split['stats']
                for i in range(min(len(names), len(values))):
                    val = _safe_float(values[i])
                    if val is not None:
                        collected[names[i]] = val
    elif isinstance(splits, dict):
        _consume_categories(splits.get('categories'))

    # Shape 2: direct statistics.categories
    if not collected and isinstance(stats_node.get('categories'), list):
        _consume_categories(stats_node.get('categories'))

    return _build_player_stat_line(collected)


def _fetch_byathlete_stats_page(page):
    url = (
        'https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/'
        f'statistics/byathlete?region=us&lang=en&contentorigin=espn&isqualified=false&page={page}&limit=250&sort=offensive.avgPoints%3Adesc'
    )
    return session.get(url, timeout=8).json()


def _fetch_byathlete_stats_map():
    """Fetch league-wide ESPN NBA player season averages keyed by athlete ID."""
    stats_map = {}
    pages_data = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as executor:
        future_map = {executor.submit(_fetch_byathlete_stats_page, page): page for page in (1, 2)}
        for fut in concurrent.futures.as_completed(future_map):
            page = future_map[fut]
            try:
                pages_data[page] = fut.result()
            except Exception as e:
                if page == 1:
                    print(f"[NBA] Failed to fetch byathlete stats map: {e}")

    for page in (1, 2):
        d = pages_data.get(page)
        if not d:
            continue
        global_cats = {c['name']: c.get('names', []) for c in d.get('categories', []) if c.get('name')}
        athletes = d.get('athletes') or []
        for entry in athletes:
            ath = entry.get('athlete') or {}
            ath_id = ath.get('id')
            if not ath_id:
                continue
            raw_stats = {}
            for cat_data in entry.get('categories', []) or []:
                names = global_cats.get(cat_data.get('name'), [])
                values = cat_data.get('values', [])
                for i in range(min(len(names), len(values))):
                    val = _safe_float(values[i])
                    if val is not None:
                        raw_stats[names[i]] = val
            parsed = _build_player_stat_line(raw_stats)
            if parsed:
                stats_map[str(ath_id)] = parsed

    return stats_map


def _get_byathlete_stats_map(cache):
    if cache is None:
        return _fetch_byathlete_stats_map()
    try:
        return cache.get_with_swr(
            'nba:byathlete_stats_v1',
            lambda: _fetch_byathlete_stats_map() or None,
            ttl=1800,
            swr_ttl=86400,
        ) or {}
    except Exception:
        return {}


def _fetch_athlete_overview_stats(athlete_id):
    if not athlete_id:
        return None
    url = f'https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/athletes/{athlete_id}/overview'
    try:
        d = session.get(url, timeout=6).json()
        return _parse_overview_statistics(d.get('statistics'))
    except Exception:
        return None


def _map_game_status(status_type):
    """Normalize an ESPN status.type dict into Airball's canonical status string."""
    status_type = status_type or {}
    status_name = str(status_type.get('name', '') or '').upper()
    is_postponed = 'POSTPONED' in status_name
    is_delayed = 'DELAYED' in status_name
    if is_postponed:
        return 'POSTPONED'
    if is_delayed:
        return 'DELAYED'
    if status_type.get('completed') or status_type.get('state') == 'post' or 'FINAL' in status_name:
        return 'FINAL'
    if status_type.get('state') == 'in' or status_name in ('STATUS_IN_PROGRESS', 'STATUS_HALFTIME'):
        return 'LIVE'
    return 'UPCOMING'


def _get_nba_summary_status(summary):
    """Return canonical Airball status string from an ESPN NBA summary payload."""
    if not isinstance(summary, dict):
        return 'UPCOMING'
    header = summary.get('header') or {}
    competitions = header.get('competitions') or []
    comp = competitions[0] if competitions else {}
    status_obj = comp.get('status') or header.get('status') or summary.get('status') or {}
    status_type = status_obj.get('type') or {}
    return _map_game_status(status_type)


def _is_nba_summary_final(summary):
    """Return True when an ESPN NBA summary indicates a completed game."""
    return isinstance(summary, dict) and _get_nba_summary_status(summary) == 'FINAL'


def _is_nba_summary_live(summary):
    """Return True when an ESPN NBA summary indicates an in-progress game."""
    return isinstance(summary, dict) and _get_nba_summary_status(summary) == 'LIVE'


def _resolve_nba_detail_ttls(status):
    """Return (soft_ttl, hard_ttl) tuned by NBA game status."""
    norm = str(status or '').upper()
    if norm == 'FINAL':
        return 604800, 2592000  # 7d soft / 30d hard
    if norm == 'LIVE':
        return 15, 600
    return 300, 1800


def _nba_summary_ttl_resolver(summary):
    """Resolve status-aware TTLs for raw ESPN NBA summary payloads."""
    if not isinstance(summary, dict):
        return 0, 0
    return _resolve_nba_detail_ttls(_get_nba_summary_status(summary))


def _get_game_summary(game_id, cache):
    """Fetch and coalesce ESPN NBA game summary responses across detail endpoints."""
    url = f"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event={game_id}"
    if cache is None:
        return session.get(url, timeout=10).json()
    return cache.get_with_swr(
        f'nba:summary_{game_id}',
        lambda: session.get(url, timeout=10).json(),
        ttl=15,
        swr_ttl=600,
        ttl_resolver=_nba_summary_ttl_resolver,
    )


def _get_fresh_cached(cache_obj, key):
    """Return a cached value only while it is within its soft TTL (fresh)."""
    if cache_obj is None:
        return None
    get_fresh = getattr(cache_obj, 'get_fresh', None)
    if callable(get_fresh):
        return get_fresh(key)
    lock = getattr(cache_obj, 'lock', None)
    store = getattr(cache_obj, 'store', None)
    if lock is not None and isinstance(store, dict):
        now = time.time()
        with lock:
            entry = store.get(key)
            if isinstance(entry, dict) and now < entry.get('soft_expiry', 0):
                return entry.get('value')
        return None
    return cache_obj.get(key)


def _is_nba_game_final(game_id, cache, summary=None, game_detail=None):
    """Return True if cached or provided metadata confirms game_id is FINAL."""
    if summary is not None and _is_nba_summary_final(summary):
        return True
    if isinstance(game_detail, dict) and game_detail.get('status') == 'FINAL':
        return True
    if cache is None:
        return False
    if cache.get(f'nba:cir_final_v1_{game_id}') is not None:
        return True
    cached_detail = cache.get(f'nba:game_detail_v2_{game_id}')
    if isinstance(cached_detail, dict) and cached_detail.get('status') == 'FINAL':
        return True
    cached_summary = cache.get(f'nba:summary_{game_id}')
    if _is_nba_summary_final(cached_summary):
        return True
    cached_bundle = cache.get(f'nba:details_v1_{game_id}')
    if isinstance(cached_bundle, dict) and cached_bundle.get('status') == 'FINAL':
        return True
    return False


_UNSET = object()


def _build_nba_game_detail(game_id, d):
    """Normalize an ESPN NBA summary payload into single-game detail JSON."""
    header = d.get('header', {})
    comps = (header.get('competitions') or [{}])[0]
    competitors = comps.get('competitors') or []
    home = next((c for c in competitors if c.get('homeAway') == 'home'), competitors[0] if competitors else {})
    away = next((c for c in competitors if c.get('homeAway') == 'away'), competitors[1] if len(competitors) > 1 else {})
    status_type = (comps.get('status') or {}).get('type') or {}
    status = _map_game_status(status_type)
    home_team = home.get('team') or {}
    away_team = away.get('team') or {}
    home_abbr = normalize_abbr_to_app(home_team.get('abbreviation', ''))
    away_abbr = normalize_abbr_to_app(away_team.get('abbreviation', ''))
    home_quarters, home_overtime = extract_line_score(home)
    away_quarters, away_overtime = extract_line_score(away)
    comp_date = comps.get('date', '')
    return {
        'id': str(game_id), 'date': comp_date.split('T')[0] if comp_date else '',
        'isoDate': comp_date, 'startTime': comp_date,
        'home': home_team.get('displayName', home_team.get('name', 'Home')),
        'away': away_team.get('displayName', away_team.get('name', 'Away')),
        'homeAbbr': home_abbr, 'awayAbbr': away_abbr,
        'homeScore': _extract_score(home.get('score')),
        'awayScore': _extract_score(away.get('score')),
        'homeQuarters': home_quarters, 'awayQuarters': away_quarters,
        'homeOvertime': home_overtime, 'awayOvertime': away_overtime,
        'status': status, 'quarter': status_type.get('detail', ''),
        'time': (comps.get('status') or {}).get('displayClock', '00:00'),
        'arena': (comps.get('venue') or {}).get('fullName', 'NBA Arena')
    }


def _build_nba_playbyplay(d):
    """Extract the 30 most recent plays from an ESPN NBA summary payload."""
    team_id_to_abbr = {}
    comps = ((d.get('header') or {}).get('competitions') or [{}])[0].get('competitors', [])
    for c in comps:
        team_info = c.get('team') or {}
        tid = team_info.get('id')
        abbr = team_info.get('abbreviation', '')
        if tid is not None and abbr:
            team_id_to_abbr[str(tid)] = normalize_abbr_to_app(abbr)
    for team_box in (d.get('boxscore') or {}).get('players', []):
        team_info = team_box.get('team') or {}
        tid = team_info.get('id')
        abbr = team_info.get('abbreviation', '')
        if tid is not None and abbr:
            team_id_to_abbr.setdefault(str(tid), normalize_abbr_to_app(abbr))

    plays = d.get('plays', [])
    mapped_actions = []
    for play in plays[::-1]:
        play_team = play.get('team') or {}
        tid = play_team.get('id')
        team_abbr = team_id_to_abbr.get(str(tid), '') if tid is not None else ''
        if not team_abbr and play_team.get('abbreviation'):
            team_abbr = normalize_abbr_to_app(play_team.get('abbreviation', ''))
        raw_id = play.get('id')
        mapped_actions.append({
            'id': str(raw_id) if raw_id is not None else '',
            'q': (play.get('period') or {}).get('number', 1),
            'time': (play.get('clock') or {}).get('displayValue', '00:00'),
            'team': team_abbr,
            'type': _classify_play_type(play),
            'text': play.get('text', ''),
            'score': f"{play.get('awayScore', 0)}-{play.get('homeScore', 0)}",
            'highlight': bool(play.get('scoringPlay', False)),
        })
        if len(mapped_actions) >= 30:
            break
    return mapped_actions


def _build_nba_shots(d):
    """Extract normalized shot-chart markers from an ESPN NBA summary payload."""
    athlete_map = {}
    team_id_to_side = {}
    comps = ((d.get('header') or {}).get('competitions') or [{}])[0].get('competitors', [])
    for c in comps:
        tid = (c.get('team') or {}).get('id')
        side = c.get('homeAway', '')
        if tid:
            team_id_to_side[tid] = side.upper()  # 'HOME' or 'AWAY'
    for team_box in (d.get('boxscore') or {}).get('players', []):
        t_id = (team_box.get('team') or {}).get('id', '')
        t_abbr = (team_box.get('team') or {}).get('abbreviation', '')
        for stat_section in team_box.get('statistics', []):
            for ath in stat_section.get('athletes', []):
                a = ath.get('athlete') or {}
                athlete_map[a.get('id')] = {
                    'name': a.get('displayName', 'Unknown'),
                    'team_id': t_id,
                    'team_abbr': normalize_abbr_to_app(t_abbr)
                }

    plays = d.get('plays', [])
    shots = []
    for play in plays:
        if not play.get('shootingPlay'):
            continue
        coord = play.get('coordinate') or {}
        espn_x = coord.get('x', -999)
        espn_y = coord.get('y', -999)
        if espn_x is None or espn_y is None or espn_x < -1000 or espn_y < -1000:
            continue

        svg_x = max(15, min(485, espn_x * 10))
        svg_y = max(15, min(455, espn_y * 8 + 56))

        participants = play.get('participants') or []
        player_id = (participants[0].get('athlete') or {}).get('id') if participants else None
        player_info = athlete_map.get(player_id, {})
        player_name = player_info.get('name', 'Unknown')
        team_abbr = player_info.get('team_abbr', '')
        team_id = play.get('team', {}).get('id', '')
        team_side = team_id_to_side.get(team_id, 'HOME')

        pts_attempted = play.get('pointsAttempted', 2)
        shot_type_text = play.get('type', {}).get('text', 'Shot')
        shot_type = f"3PT {shot_type_text}" if pts_attempted == 3 else shot_type_text

        text = play.get('text', '')
        dist = ''
        dist_match = re.search(r'(\d+)-foot', text)
        if dist_match:
            dist = f"{dist_match.group(1)}ft"

        shots.append({
            'id': play.get('id', ''),
            'x': round(svg_x),
            'y': round(svg_y),
            'made': play.get('scoringPlay', False),
            'player': player_name,
            'team': team_side,
            'teamAbbr': team_abbr,
            'type': shot_type,
            'pts': pts_attempted if play.get('scoringPlay') else 0,
            'q': play.get('period', {}).get('number', 1),
            'time': play.get('clock', {}).get('displayValue', ''),
            'dist': dist
        })
    return shots


def _build_nba_boxscore(game_id, d, cache, cir_snapshot=_UNSET):
    """Extract normalized box score rows with optional CIR rating enrichment."""
    team_side_map = {}
    comps = ((d.get('header') or {}).get('competitions') or [{}])[0].get('competitors', [])
    for c in comps:
        team_side_map[(c.get('team') or {}).get('id')] = c.get('homeAway')
    boxscore_data = (d.get('boxscore') or {}).get('players', [])
    result = {'home': [], 'away': []}
    for team_box in boxscore_data:
        t_id = (team_box.get('team') or {}).get('id')
        team_side = team_side_map.get(t_id)
        if team_side is None:
            used_sides = [team_side_map.get(tid) for tid in team_side_map if team_side_map.get(tid)]
            team_side = 'away' if 'home' in used_sides else 'home'
        statistics_list = team_box.get('statistics') or []
        if not statistics_list:
            continue
        stats_keys = statistics_list[0].get('names', [])
        athletes = statistics_list[0].get('athletes', [])

        def stat_value(stats_arr, *names, default='0'):
            for name in names:
                if name in stats_keys:
                    return stats_arr[stats_keys.index(name)]
            return default

        def int_stat(stats_arr, *names):
            try:
                return int(float(stat_value(stats_arr, *names)))
            except (TypeError, ValueError):
                return 0

        def split_stat(stats_arr, *names):
            value = str(stat_value(stats_arr, *names, default='0-0'))
            try:
                made, attempts = value.split('-', 1)
                return int(made), int(attempts)
            except (TypeError, ValueError):
                return 0, 0

        mapped = []
        for idx, ath in enumerate(athletes):
            if ath.get('didNotPlay'):
                continue
            stats_arr = ath.get('stats', [])
            if not stats_arr:
                continue
            athlete_info = ath.get('athlete') or {}
            player_id = athlete_info.get('id')
            player_name = athlete_info.get('displayName', 'Unknown')
            fgm, fga = split_stat(stats_arr, 'FG')
            three_pm, three_pa = split_stat(stats_arr, '3PT', '3P')
            ftm, fta = split_stat(stats_arr, 'FT')
            raw_pos = athlete_info.get('position')
            pos_abbr = (raw_pos.get('abbreviation') or '') if isinstance(raw_pos, dict) else ''
            raw_jersey = athlete_info.get('jersey', '')
            mapped.append({
                'id': str(player_id) if player_id is not None else f"{team_side}-{player_name}-{idx}",
                'name': player_name,
                'starter': bool(ath.get('starter', False)),
                'num': str(raw_jersey) if raw_jersey is not None else '',
                'pos': pos_abbr,
                'min': stat_value(stats_arr, 'MIN'),
                'pts': int_stat(stats_arr, 'PTS'),
                'reb': int_stat(stats_arr, 'REB'),
                'ast': int_stat(stats_arr, 'AST'),
                'stl': int_stat(stats_arr, 'STL'),
                'blk': int_stat(stats_arr, 'BLK'),
                'to': int_stat(stats_arr, 'TO', 'TOV'),
                'pf': int_stat(stats_arr, 'PF'),
                'pm': int_stat(stats_arr, '+/-', 'PLUS_MINUS'),
                'fgm': fgm, 'fga': fga,
                'threePm': three_pm, 'threePa': three_pa,
                'ftm': ftm, 'fta': fta
            })
        result[team_side] = mapped

    cir_players = {}
    resolved_snapshot = cir_snapshot
    if resolved_snapshot is _UNSET:
        try:
            resolved_snapshot = compute_nba_cir_snapshot(str(game_id), cache, summary=d)
        except Exception as cir_err:
            print(f"[CIR-NBA] Notice: boxscore CIR hydration failed for {game_id}: {cir_err}")
            resolved_snapshot = None
    if isinstance(resolved_snapshot, dict):
        cir_players = resolved_snapshot.get('players') or {}

    if cir_players:
        for side in ('home', 'away'):
            for mapped_player in result[side]:
                p_cir = cir_players.get(mapped_player['id'])
                if p_cir:
                    mapped_player['rating'] = p_cir['rating']
                    mapped_player['ratingDelta'] = p_cir.get('delta', 0.0)
                    mapped_player['zScore'] = p_cir.get('z_score', 0.0)
                    mapped_player['isProvisional'] = p_cir.get('is_provisional', True)
                    mapped_player['hasParticipated'] = p_cir.get('has_participated', False)
                    mapped_player['minutesPlayed'] = p_cir.get('minutes_played', 0.0)
                    mapped_player['isOnPitch'] = p_cir.get('is_on_pitch', False)
                    mapped_player['breakdown'] = p_cir.get('breakdown', {'positive': [], 'negative': []})
    return result


def _nba_bundle_ttl_resolver(bundle):
    """Resolve status-aware TTLs for consolidated NBA game details bundles."""
    if not isinstance(bundle, dict):
        return 0, 0
    status = bundle.get('status', 'UPCOMING')
    box = bundle.get('boxScore') or {}
    has_box = bool(box.get('home')) or bool(box.get('away'))
    if status in ('FINAL', 'LIVE') and not has_box:
        return 30, 120
    return _resolve_nba_detail_ttls(status)


def build_nba_game_details_bundle(game_id, cache):
    """Fetch summary once, build full game bundle, and warm individual sub-caches."""
    d = _get_game_summary(game_id, cache)
    if not isinstance(d, dict):
        raise ValueError(f"Invalid NBA game summary for {game_id}")
    game = _build_nba_game_detail(game_id, d)
    status = game.get('status', 'UPCOMING')
    play_by_play = _build_nba_playbyplay(d)
    shots = _build_nba_shots(d)

    ratings = None
    try:
        ratings = compute_nba_cir_snapshot(str(game_id), cache, summary=d)
    except Exception as cir_err:
        print(f"[CIR-NBA] Notice: details bundle CIR failed for {game_id}: {cir_err}")

    box_score = _build_nba_boxscore(game_id, d, cache, cir_snapshot=ratings)

    if cache is not None:
        ttl, swr_ttl = _resolve_nba_detail_ttls(status)
        cache.set(f'nba:game_detail_v2_{game_id}', game, ttl=ttl, swr_ttl=swr_ttl)
        has_box = bool(box_score.get('home')) or bool(box_score.get('away'))
        box_ttl, box_swr = (30, 120) if (status in ('FINAL', 'LIVE') and not has_box) else (ttl, swr_ttl)
        cache.set(f'nba:box_{game_id}', box_score, ttl=box_ttl, swr_ttl=box_swr)
        pbp_ttl, pbp_swr = (30, 120) if (status in ('FINAL', 'LIVE') and not play_by_play) else (ttl, swr_ttl)
        cache.set(f'nba:pbp_{game_id}', play_by_play, ttl=pbp_ttl, swr_ttl=pbp_swr)
        shots_ttl, shots_swr = (30, 120) if (status in ('FINAL', 'LIVE') and not shots) else (ttl, swr_ttl)
        cache.set(f'nba:shots_{game_id}', shots, ttl=shots_ttl, swr_ttl=shots_swr)

    return {
        'game': game,
        'boxScore': box_score,
        'playByPlay': play_by_play,
        'shots': shots,
        'ratings': ratings,
        'status': status,
    }


def _is_manual_cir_engine(match_id):
    """Return True if match_id is tracked by a manually ingested (non-ESPN) engine."""
    engine = cir_registry.get_engine(str(match_id))
    return engine is not None and getattr(engine, '_cir_source', None) != 'espn_nba'


def compute_nba_cir_snapshot(game_id, cache, summary=None):
    """Compute or retrieve a CIR RATING_SNAPSHOT for an NBA game."""
    if not isinstance(game_id, str) or not game_id.strip():
        raise ValueError("game_id must be a non-empty string")
    game_id = game_id.strip()

    final_cache_key = f'nba:cir_final_v1_{game_id}'
    if cache is not None:
        cached_final = cache.get(final_cache_key)
        if cached_final is not None:
            return cached_final

    live_cache_key = f'nba:cir_live_v1_{game_id}'

    if summary is None:
        if cache is not None:
            fresh_live = _get_fresh_cached(cache, live_cache_key)
            if fresh_live is not None:
                return fresh_live

        if _is_manual_cir_engine(game_id):
            manual_snapshot = cir_registry.get_snapshot(game_id)
            if manual_snapshot is not None:
                return manual_snapshot

        try:
            summary = _get_game_summary(game_id, cache)
        except ProviderUnavailableError:
            stale_live = cache.get(live_cache_key) if cache is not None else None
            if stale_live is not None:
                return stale_live
            raise

    if not isinstance(summary, dict):
        raise ValueError(f"Invalid NBA game summary for {game_id}")

    prev_snapshot = cache.get(live_cache_key) if cache is not None else None
    if prev_snapshot is None and not _is_manual_cir_engine(game_id):
        existing_engine = cir_registry.get_engine(game_id)
        if existing_engine is not None:
            prev_snapshot = existing_engine.get_snapshot()

    snapshot = hydrate_nba_match_from_summary(game_id, summary, registry=cir_registry)

    engine = cir_registry.get_engine(game_id)
    if engine is not None:
        engine._cir_source = 'espn_nba'

    if isinstance(prev_snapshot, dict) and isinstance(snapshot, dict):
        prev_players = prev_snapshot.get('players') or {}
        curr_players = snapshot.get('players') or {}
        for pid, p_data in curr_players.items():
            if not isinstance(p_data, dict):
                continue
            prev_p = prev_players.get(pid)
            if not isinstance(prev_p, dict):
                continue
            if 'rating' in p_data and 'rating' in prev_p:
                computed_delta = round(float(p_data['rating']) - float(prev_p['rating']), 1)
                if computed_delta != 0.0:
                    p_data['delta'] = computed_delta

    if _is_nba_summary_final(summary):
        if cache is not None:
            cache.set(final_cache_key, snapshot, ttl=3600, swr_ttl=86400)
            cir_registry.evict_match(game_id)
    elif cache is not None:
        cache.set(live_cache_key, snapshot, ttl=15, swr_ttl=120)

    return snapshot


def _classify_play_type(play):
    """Classify an ESPN play object into the Play-by-Play UI badge type."""
    play_type_text = ((play.get('type') or {}).get('text') or '').lower()
    text = (play.get('text') or '').lower()
    if 'timeout' in play_type_text or 'timeout' in text:
        return 'TIMEOUT'
    if 'foul' in play_type_text or 'foul' in text:
        return 'FOUL'
    if (
        'free throw' in play_type_text
        or 'free throw' in text
        or play.get('scoreValue') == 1
        or play.get('pointsAttempted') == 1
    ):
        return 'FT'
    if (
        play.get('scoreValue') == 3
        or play.get('pointsAttempted') == 3
        or 'three point' in play_type_text
        or '3-pt' in text
        or 'three point' in text
    ):
        return '3PT'
    if (
        play.get('shootingPlay')
        or play.get('scoreValue') == 2
        or play.get('pointsAttempted') == 2
    ):
        return '2PT'
    return 'PLAY'


def extract_stats_from_competitors(competitors):
    stats = {
        'fgPct': {'home': 0.0, 'away': 0.0},
        'fg3Pct': {'home': 0.0, 'away': 0.0},
        'rebounds': {'home': 0, 'away': 0},
        'assists': {'home': 0, 'away': 0},
        'turnovers': {'home': 0, 'away': 0}
    }
    has_any = False
    for c in competitors:
        ha = c.get('homeAway', 'home')
        team_stats = {s['name']: s.get('displayValue', '0') for s in c.get('statistics', [])}
        if team_stats:
            has_any = True
            try: stats['fgPct'][ha] = float(team_stats.get('fieldGoalPct', '0'))
            except (ValueError, TypeError): pass
            try: stats['fg3Pct'][ha] = float(team_stats.get('threePointFieldGoalPct', team_stats.get('threePointPct', '0')))
            except (ValueError, TypeError): pass
            try: stats['rebounds'][ha] = int(float(team_stats.get('rebounds', team_stats.get('totalRebounds', '0'))))
            except (ValueError, TypeError): pass
            try: stats['assists'][ha] = int(float(team_stats.get('assists', '0')))
            except (ValueError, TypeError): pass
            try: stats['turnovers'][ha] = int(float(team_stats.get('turnovers', '0')))
            except (ValueError, TypeError): pass
    return stats if has_any else None


def extract_line_score(competitor):
    """Normalize ESPN period scores into regulation quarters and overtime."""
    quarters = []
    overtime = []
    for period in competitor.get('linescores', []):
        value = period.get('displayValue', period.get('value', 0))
        try:
            value = int(float(value))
        except (TypeError, ValueError):
            value = 0
        if period.get('period', len(quarters) + len(overtime) + 1) <= 4:
            quarters.append(value)
        else:
            overtime.append(value)
    return quarters, sum(overtime) if overtime else 0


def map_espn_event(ev):
    competitions = ev.get('competitions') or []
    if not competitions:
        return None
    comp = competitions[0]
    competitors = comp.get('competitors') or []
    home_team = next((c for c in competitors if c.get('homeAway') == 'home'), None)
    away_team = next((c for c in competitors if c.get('homeAway') == 'away'), None)
    if not home_team or not away_team:
        return None

    home_team_info = home_team.get('team') or {}
    away_team_info = away_team.get('team') or {}
    status_obj = ev.get('status') or comp.get('status') or {}
    status_type = status_obj.get('type') or {}
    status = _map_game_status(status_type)
    quarter = status_type.get('detail', '')
    time_val = status_obj.get('displayClock', '') if status == 'LIVE' else ('00:00' if status == 'FINAL' else 'Upcoming')
    home_abbr = home_team_info.get('abbreviation', '')
    away_abbr = away_team_info.get('abbreviation', '')
    home_quarters, home_overtime = extract_line_score(home_team)
    away_quarters, away_overtime = extract_line_score(away_team)
    game_id = ev.get('id', '')
    game_stats = extract_stats_from_competitors(competitors)
    if not game_stats:
        game_stats = {
            'fgPct': {'home': 0.0, 'away': 0.0}, 'fg3Pct': {'home': 0.0, 'away': 0.0},
            'rebounds': {'home': 0, 'away': 0}, 'assists': {'home': 0, 'away': 0},
            'turnovers': {'home': 0, 'away': 0}
        }
    ev_date = ev.get('date', '')
    return {
        'id': game_id, 'date': ev_date.split('T')[0] if ev_date else '',
        'isoDate': ev_date, 'startTime': ev_date,
        'home': home_team_info.get('name', 'Home'), 'away': away_team_info.get('name', 'Away'),
        'homeAbbr': normalize_abbr_to_app(home_abbr), 'awayAbbr': normalize_abbr_to_app(away_abbr),
        'homeScore': _extract_score(home_team.get('score')),
        'awayScore': _extract_score(away_team.get('score')),
        'homeColor': TEAM_COLORS.get(normalize_abbr_to_app(home_abbr), '#f58426'),
        'awayColor': TEAM_COLORS.get(normalize_abbr_to_app(away_abbr), '#1d428a'),
        'homeLogo': home_team_info.get('logo', ''),
        'awayLogo': away_team_info.get('logo', ''),
        'homeQuarters': home_quarters, 'awayQuarters': away_quarters,
        'homeOvertime': home_overtime, 'awayOvertime': away_overtime,
        'quarter': quarter, 'time': time_val, 'status': status,
        'arena': (comp.get('venue') or {}).get('fullName', 'NBA Arena'),
        'stats': game_stats, 'playByPlay': [], 'boxScore': {'home': [], 'away': []}
    }


def compute_today_games(cache, date_str=None, tz_name=None):
    tz = None
    if tz_name:
        try:
            import zoneinfo
            tz = zoneinfo.ZoneInfo(tz_name)
        except Exception as e:
            print(f"Warning: Unknown timezone {tz_name}: {e}")
            tz = None

    # If no timezone is specified, preserve direct ESPN scoreboard query
    if not tz:
        url = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard"
        if date_str:
            clean_date = date_str.replace('-', '')
            url += f"?dates={clean_date}"
        try:
            d = session.get(url, timeout=10).json()
        except Exception as e:
            # Keep this route's contract consistent even if a test double or
            # a future session implementation raises a raw requests error.
            raise ProviderUnavailableError("NBA scoreboard is temporarily unavailable") from e
        return [g for g in (map_espn_event(ev) for ev in d.get('events', [])) if g is not None]

    # Timezone-aware date resolution: determine US Eastern scoreboard dates overlapping target calendar day
    import zoneinfo
    us_tz = zoneinfo.ZoneInfo('America/New_York')

    if date_str:
        clean = date_str.replace('-', '')
        y, m, d = int(clean[:4]), int(clean[4:6]), int(clean[6:8])
    else:
        now_tz = datetime.datetime.now(tz)
        y, m, d = now_tz.year, now_tz.month, now_tz.day

    target_iso = f"{y:04d}-{m:02d}-{d:02d}"

    start_dt = datetime.datetime(y, m, d, 0, 0, 0, tzinfo=tz)
    end_dt = datetime.datetime(y, m, d, 23, 59, 59, 999999, tzinfo=tz)

    start_us = start_dt.astimezone(us_tz).strftime('%Y%m%d')
    end_us = end_dt.astimezone(us_tz).strftime('%Y%m%d')

    espn_dates = [start_us]
    if end_us != start_us:
        espn_dates.append(end_us)

    def _fetch_scoreboard_date(ed):
        url = f"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates={ed}"
        try:
            res = session.get(url, timeout=10).json()
            return res.get('events', []), True
        except Exception as e:
            print(f"Warning: Failed to fetch scoreboard for {ed}: {e}")
            return [], False

    if len(espn_dates) == 1:
        date_results = [_fetch_scoreboard_date(espn_dates[0])]
    else:
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as executor:
            date_results = list(executor.map(_fetch_scoreboard_date, espn_dates))

    all_events = []
    seen_ids = set()
    successful_fetches = 0
    for events, ok in date_results:
        if ok:
            successful_fetches += 1
        for ev in events:
            if ev.get('id') not in seen_ids:
                seen_ids.add(ev.get('id'))
                all_events.append(ev)

    today_in_tz = datetime.datetime.now(tz).strftime('%Y-%m-%d')
    is_target_today = (target_iso == today_in_tz)

    mapped_games = []
    for ev in all_events:
        try:
            mapped = map_espn_event(ev)
        except Exception as e:
            print(f"Warning: Failed to map event {ev.get('id')}: {e}")
            continue
        if mapped is None:
            continue

        ev_date = ev.get('date', '')
        include_game = False

        if ev_date:
            try:
                dt = datetime.datetime.fromisoformat(ev_date.replace('Z', '+00:00'))
                dt_tz = dt.astimezone(tz)
                game_day = dt_tz.strftime('%Y-%m-%d')
                if game_day == target_iso:
                    include_game = True
            except Exception:
                pass

        if not include_game and is_target_today and mapped['status'] == 'LIVE':
            include_game = True

        if include_game:
            mapped_games.append(mapped)

    if mapped_games:
        return mapped_games

    # Only a complete upstream response can establish that this is really an
    # empty calendar day. If one of the timezone-overlap requests failed, do
    # not cache an empty response that could hide games from the other date.
    if successful_fetches == len(espn_dates):
        return []

    # Keep the outage fallback timezone-correct rather than returning an empty
    # state for the whole application. These records are intentionally limited
    # to the bundled snapshot and are superseded on the next successful fetch.
    for game in _BUNDLED_SCOREBOARD_GAMES:
        try:
            game_day = datetime.datetime.fromisoformat(
                game['isoDate'].replace('Z', '+00:00')
            ).astimezone(tz).strftime('%Y-%m-%d')
            if game_day == target_iso:
                mapped_games.append(dict(game))
        except (KeyError, ValueError):
            continue
    if mapped_games:
        return mapped_games

    raise ProviderUnavailableError(
        f"NBA scoreboard unavailable for ESPN dates: {', '.join(espn_dates)}"
    )



def _get_standings_raw(cache):
    url = 'https://site.api.espn.com/apis/v2/sports/basketball/nba/standings'
    if cache is None:
        return session.get(url, timeout=10).json()
    return cache.get_with_swr(
        'nba:standings_raw_v1',
        lambda: session.get(url, timeout=10).json(),
        ttl=300,
        swr_ttl=3600,
    )


def compute_standings(cache=None):
    d = _get_standings_raw(cache)
    standings = {'Eastern': [], 'Western': []}
    for conf in d.get('children', []):
        c_name = 'Eastern' if 'Eastern' in conf['name'] else 'Western'
        for tm in conf['standings']['entries']:
            stats = {s['name']: s['displayValue'] for s in tm['stats']}
            rank = 0
            for s in tm.get('stats', []):
                if s.get('type') == 'playoffseed':
                    rank = _safe_int(s.get('value', 0))
                    break
            l10 = next((s['displayValue'] for s in tm.get('stats', []) if s.get('id') == '901'), '0-0')
            espn_abbr = tm['team']['abbreviation']
            app_abbr = normalize_abbr_to_app(espn_abbr)
            standings[c_name].append({
                'rank': rank, 'team': tm['team']['displayName'], 'abbr': app_abbr,
                'wins': _safe_int(stats.get('wins', 0)), 'losses': _safe_int(stats.get('losses', 0)),
                'pct': stats.get('winPercent', '.000'), 'gb': stats.get('gamesBehind', '-'),
                'streak': stats.get('streak', '-'), 'last10': l10
            })
    standings['Eastern'].sort(key=lambda x: x['rank'])
    standings['Western'].sort(key=lambda x: x['rank'])
    return standings


def compute_players():
    try:
        url = 'https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/statistics/byathlete?region=us&lang=en&contentorigin=espn&isqualified=true&page=1&limit=100&sort=offensive.avgPoints%3Adesc'
        d = session.get(url, timeout=10).json()
        global_cats = {c['name']: c['names'] for c in d.get('categories', [])}
        result_players = []
        for p in d.get('athletes', []):
            ath = p['athlete']
            stats_dict = {}
            for cat_data in p.get('categories', []):
                cat_name = cat_data['name']
                names = global_cats.get(cat_name, [])
                values = cat_data.get('values', [])
                for i in range(min(len(names), len(values))):
                    try:
                        stats_dict[names[i]] = float(values[i])
                    except (TypeError, ValueError):
                        pass
            result_players.append({
                'id': ath['id'], 'name': ath['displayName'], 'team': ath['teamShortName'],
                'pos': ath.get('position', {}).get('abbreviation', 'N/A'),
                'ppg': round(stats_dict.get('avgPoints', 0), 1),
                'rpg': round(stats_dict.get('avgRebounds', 0), 1),
                'apg': round(stats_dict.get('avgAssists', 0), 1),
                'status': 'Active'
            })
        if result_players:
            return result_players
    except Exception as e:
        print(f"[NBA] ESPN compute_players failed, falling back to BallDontLie: {e}")

    try:
        from backend.adapters.balldontlie import get_players
        bdl_res = get_players(per_page=50)
        if bdl_res and bdl_res.get('data'):
            return bdl_res['data']
    except Exception as e2:
        print(f"[NBA] BallDontLie fallback failed: {e2}")

    return []


def compute_stats_leaders():
    url = 'https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/statistics/byathlete?region=us&lang=en&contentorigin=espn&isqualified=true&page=1&limit=100&sort=offensive.avgPoints%3Adesc'
    d = session.get(url, timeout=10).json()
    global_cats = {c['name']: c['names'] for c in d.get('categories', [])}
    all_players = []
    for p in d.get('athletes', []):
        ath = p['athlete']
        stats_dict = {}
        for cat_data in p.get('categories', []):
            cat_name = cat_data['name']
            names = global_cats.get(cat_name, [])
            values = cat_data.get('values', [])
            for i in range(min(len(names), len(values))):
                stats_dict[names[i]] = float(values[i])
        all_players.append({
            'name': ath['displayName'], 'team': ath['teamShortName'],
            'Points': stats_dict.get('avgPoints', 0), 'Rebounds': stats_dict.get('avgRebounds', 0),
            'Assists': stats_dict.get('avgAssists', 0), 'Steals': stats_dict.get('avgSteals', 0),
            'Blocks': stats_dict.get('avgBlocks', 0)
        })

    def get_top(stat_key):
        sorted_p = sorted(all_players, key=lambda x: x[stat_key], reverse=True)[:8]
        return [{'rank': i+1, 'name': p['name'], 'team': p['team'], 'value': round(p[stat_key], 1)} for i, p in enumerate(sorted_p)]

    return {
        'Points': get_top('Points'), 'Rebounds': get_top('Rebounds'),
        'Assists': get_top('Assists'), 'Steals': get_top('Steals'), 'Blocks': get_top('Blocks')
    }


def compute_games_list():
    # Fetch the full regular season schedule by combining team schedules
    def fetch_team_schedule(team_id):
        try:
            # seasontype=2 is regular season
            url = f"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/{team_id}/schedule?seasontype=2"
            return session.get(url, timeout=10).json().get('events', []), True
        except Exception as e:
            print(f"Error fetching schedule for team {team_id}: {e}")
            return [], False

    team_ids = list(TEAM_IDS.values())
    all_events = []
    successful_fetches = 0

    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as executor:
        for events, ok in executor.map(fetch_team_schedule, team_ids):
            if ok:
                successful_fetches += 1
            if events:
                all_events.extend(events)

    if not all_events:
        # Fallback if something went wrong
        fallback_url = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard"
        try:
            all_events = session.get(fallback_url, timeout=10).json().get('events', []) or []
        except Exception as e:
            raise ProviderUnavailableError("NBA games list is temporarily unavailable") from e
        if successful_fetches == 0 and not all_events:
            raise ProviderUnavailableError("NBA games list is temporarily unavailable")

    games = []
    seen_ids = set()

    for ev in all_events:
        game_id = ev.get('id')
        if not game_id or game_id in seen_ids:
            continue
        seen_ids.add(game_id)

        competitions = ev.get('competitions') or []
        if not competitions:
            continue
        comp = competitions[0]
        competitors = comp.get('competitors') or []
        home = next((c for c in competitors if c.get('homeAway') == 'home'), None)
        away = next((c for c in competitors if c.get('homeAway') == 'away'), None)

        if not home or not away:
            continue

        status_type = (ev.get('status') or comp.get('status') or {}).get('type') or {}
        status = _map_game_status(status_type)

        home_team_info = home.get('team') or {}
        away_team_info = away.get('team') or {}
        ev_date = ev.get('date', '') or comp.get('date', '')
        games.append({
            'id': game_id,
            'date': ev_date.split('T')[0] if ev_date else '',
            'isoDate': ev_date,
            'startTime': ev_date,
            'home': home_team_info.get('shortDisplayName', home_team_info.get('name', '')),
            'away': away_team_info.get('shortDisplayName', away_team_info.get('name', '')),
            'homeAbbr': normalize_abbr_to_app(home_team_info.get('abbreviation', '')),
            'awayAbbr': normalize_abbr_to_app(away_team_info.get('abbreviation', '')),
            'homeScore': _extract_score(home.get('score')),
            'awayScore': _extract_score(away.get('score')),
            'status': status,
            'arena': (comp.get('venue') or {}).get('fullName', 'NBA Arena')
        })

    # Keep the most recent finished games at the top of the Games tab. The
    # endpoint is refreshed throughout the day so completed games appear
    # without waiting for the next season snapshot.
    games.sort(key=lambda x: x['isoDate'] or x['date'], reverse=True)
    return games


def _resolve_nba_date_cache_policy(date_str=None, tz_name=None):
    """Partition NBA date caches by past/today/upcoming in the target timezone."""
    import zoneinfo

    tz = None
    if tz_name:
        try:
            tz = zoneinfo.ZoneInfo(tz_name)
        except Exception:
            tz = None
    effective_tz = tz or zoneinfo.ZoneInfo('America/New_York')
    today_in_tz = datetime.datetime.now(effective_tz).date()

    target_date = today_in_tz
    if date_str:
        clean = date_str.replace('-', '')
        if len(clean) == 8 and clean.isdigit():
            target_date = datetime.date(int(clean[:4]), int(clean[4:6]), int(clean[6:8]))

    iso_date = target_date.strftime('%Y-%m-%d')
    if not date_str and not tz_name:
        cache_key = 'nba:today_games'
    elif date_str and not tz_name:
        cache_key = f'nba:games_by_date_{iso_date}'
    else:
        cache_key = f'nba:games_{iso_date}_{tz_name or "default"}'

    if target_date < today_in_tz:
        bucket = 'past'
        default_ttl, default_swr = 21600, 86400

        def ttl_resolver(games):
            if isinstance(games, list) and len(games) > 0:
                if all(str(g.get('status', '')).upper() in ('FINAL', 'POSTPONED') for g in games):
                    return 21600, 86400
                return 30, 300
            if (today_in_tz - target_date).days >= 1:
                return 3600, 86400
            return 60, 600
    elif target_date == today_in_tz:
        bucket = 'today'
        default_ttl, default_swr = 20, 300

        def ttl_resolver(_games):
            return 20, 300
    else:
        bucket = 'upcoming'
        default_ttl, default_swr = 600, 3600

        def ttl_resolver(_games):
            return 600, 3600

    return {
        'cache_key': cache_key,
        'bucket': bucket,
        'target_date': iso_date,
        'ttl': default_ttl,
        'swr_ttl': default_swr,
        'ttl_resolver': ttl_resolver,
    }


def register_routes(app, cache):
    """Register all NBA API routes under /api/nba/... and legacy /api/... aliases."""

    # --- Today's games ---
    @app.route('/api/nba/games/today')
    @app.route('/api/games/today')
    def nba_today_games():
        date_param = request.args.get('date')
        tz_param = request.args.get('tz')
        try:
            policy = _resolve_nba_date_cache_policy(date_str=date_param, tz_name=tz_param)
            data = cache.get_with_swr(
                policy['cache_key'],
                lambda: compute_today_games(cache, date_str=date_param, tz_name=tz_param),
                ttl=policy['ttl'],
                swr_ttl=policy['swr_ttl'],
                ttl_resolver=policy['ttl_resolver'],
            )
            return jsonify(data)
        except ProviderUnavailableError as e:
            print("ERROR nba today games: provider unavailable:", e)
            response = jsonify({
                'error': 'NBA scoreboard temporarily unavailable',
                'temporary_unavailable': True,
                'games': [],
            })
            response.headers['Retry-After'] = '30'
            return response, 503
        except Exception as e:
            print("ERROR nba today games:", e)
            return jsonify({'error': 'Failed to fetch games', 'games': []}), 500

    # --- Consolidated Game Details Bundle ---
    @app.route('/api/nba/games/<game_id>/details')
    @app.route('/api/games/<game_id>/details', endpoint='legacy_game_details')
    def nba_game_details(game_id):
        if not SAFE_SLUG_REGEX.match(game_id or ''):
            return jsonify({'error': 'Invalid game ID'}), 400
        cache_key = f'nba:details_v1_{game_id}'
        try:
            bundle = cache.get_with_swr(
                cache_key,
                lambda: build_nba_game_details_bundle(game_id, cache),
                ttl=15,
                swr_ttl=600,
                ttl_resolver=_nba_bundle_ttl_resolver,
            )
            resp = jsonify(bundle)
            if isinstance(bundle, dict) and bundle.get('status') == 'FINAL':
                resp.headers['X-Airball-Cache-Profile'] = 'final'
            return resp
        except ProviderUnavailableError as e:
            print(f"ERROR nba_game_details {game_id}: provider unavailable:", e)
            return jsonify({'error': 'NBA game details temporarily unavailable'}), 503
        except Exception as e:
            print(f"ERROR nba_game_details {game_id}:", e)
            return jsonify({'error': 'Game not found'}), 404

    # --- Single game detail ---
    @app.route('/api/nba/games/<game_id>')
    @app.route('/api/games/<game_id>', endpoint='legacy_game_detail')
    def nba_single_game(game_id):
        if not SAFE_SLUG_REGEX.match(game_id or ''):
            return jsonify({'error': 'Invalid game ID'}), 400
        # Versioned key invalidates detail payloads cached before line scores
        # were included in the normalized game response.
        cache_key = f'nba:game_detail_v2_{game_id}'

        def _compute_detail():
            d = _get_game_summary(game_id, cache)
            if not isinstance(d, dict):
                raise ValueError(f"Invalid NBA summary for {game_id}")
            return _build_nba_game_detail(game_id, d)

        def _detail_ttl_resolver(game_data):
            if not isinstance(game_data, dict):
                return 0, 0
            return _resolve_nba_detail_ttls(game_data.get('status'))

        try:
            game_data = cache.get_with_swr(
                cache_key,
                _compute_detail,
                ttl=15,
                swr_ttl=600,
                ttl_resolver=_detail_ttl_resolver,
            )
            resp = jsonify(game_data)
            if isinstance(game_data, dict) and game_data.get('status') == 'FINAL':
                resp.headers['X-Airball-Cache-Profile'] = 'final'
            return resp
        except Exception as e:
            print(f"ERROR nba_single_game {game_id}:", e)
            return jsonify({'error': 'Game not found'}), 404

    # --- Play-by-play ---
    @app.route('/api/nba/games/<game_id>/playbyplay')
    @app.route('/api/games/<game_id>/playbyplay', endpoint='legacy_pbp')
    def nba_playbyplay(game_id):
        if not SAFE_SLUG_REGEX.match(game_id or ''):
            return jsonify({'error': 'Invalid game ID'}), 400
        cache_key = f'nba:pbp_{game_id}'
        status_holder = {'status': None}

        def _compute_pbp():
            d = _get_game_summary(game_id, cache)
            if not isinstance(d, dict):
                raise ValueError(f"Invalid NBA summary for {game_id}")
            status_holder['status'] = _get_nba_summary_status(d)
            return _build_nba_playbyplay(d)

        def _pbp_ttl_resolver(actions):
            if not isinstance(actions, list):
                return 0, 0
            status = status_holder.get('status')
            if not status:
                cached_summary = cache.get(f'nba:summary_{game_id}')
                status = _get_nba_summary_status(cached_summary) if isinstance(cached_summary, dict) else 'UPCOMING'
            if status in ('FINAL', 'LIVE') and not actions:
                return 30, 120
            return _resolve_nba_detail_ttls(status)

        try:
            mapped_actions = cache.get_with_swr(
                cache_key,
                _compute_pbp,
                ttl=15,
                swr_ttl=600,
                ttl_resolver=_pbp_ttl_resolver,
            )
            resp = jsonify(mapped_actions)
            if _is_nba_game_final(game_id, cache):
                resp.headers['X-Airball-Cache-Profile'] = 'final'
            return resp
        except Exception as e:
            print("ERROR nba playbyplay:", e)
            return jsonify([])

    # --- Shot Chart Data ---
    @app.route('/api/nba/games/<game_id>/shots')
    @app.route('/api/games/<game_id>/shots', endpoint='legacy_shots')
    def nba_shots(game_id):
        if not SAFE_SLUG_REGEX.match(game_id or ''):
            return jsonify({'error': 'Invalid game ID'}), 400
        cache_key = f'nba:shots_{game_id}'
        status_holder = {'status': None}

        def _compute_shots():
            d = _get_game_summary(game_id, cache)
            if not isinstance(d, dict):
                raise ValueError(f"Invalid NBA summary for {game_id}")
            status_holder['status'] = _get_nba_summary_status(d)
            return _build_nba_shots(d)

        def _shots_ttl_resolver(shots):
            if not isinstance(shots, list):
                return 0, 0
            status = status_holder.get('status')
            if not status:
                cached_summary = cache.get(f'nba:summary_{game_id}')
                status = _get_nba_summary_status(cached_summary) if isinstance(cached_summary, dict) else 'UPCOMING'
            if status in ('FINAL', 'LIVE') and not shots:
                return 30, 120
            return _resolve_nba_detail_ttls(status)

        try:
            shots = cache.get_with_swr(
                cache_key,
                _compute_shots,
                ttl=15,
                swr_ttl=600,
                ttl_resolver=_shots_ttl_resolver,
            )
            resp = jsonify(shots)
            if _is_nba_game_final(game_id, cache):
                resp.headers['X-Airball-Cache-Profile'] = 'final'
            return resp
        except Exception as e:
            print(f"ERROR nba shots {game_id}:", e)
            return jsonify([])

    # --- Box Score ---
    @app.route('/api/nba/games/<game_id>/boxscore')
    @app.route('/api/games/<game_id>/boxscore', endpoint='legacy_boxscore')
    def nba_boxscore(game_id):
        if not SAFE_SLUG_REGEX.match(game_id or ''):
            return jsonify({'error': 'Invalid game ID'}), 400
        cache_key = f'nba:box_{game_id}'
        status_holder = {'status': None}

        def _compute_box():
            d = _get_game_summary(game_id, cache)
            if not isinstance(d, dict):
                raise ValueError(f"Invalid NBA summary for {game_id}")
            status_holder['status'] = _get_nba_summary_status(d)
            return _build_nba_boxscore(game_id, d, cache)

        def _box_ttl_resolver(box_data):
            if not isinstance(box_data, dict):
                return 0, 0
            status = status_holder.get('status')
            if not status:
                cached_summary = cache.get(f'nba:summary_{game_id}')
                status = _get_nba_summary_status(cached_summary) if isinstance(cached_summary, dict) else 'UPCOMING'
            has_players = bool(box_data.get('home')) or bool(box_data.get('away'))
            if status in ('FINAL', 'LIVE') and not has_players:
                return 30, 120
            return _resolve_nba_detail_ttls(status)

        try:
            result = cache.get_with_swr(
                cache_key,
                _compute_box,
                ttl=15,
                swr_ttl=600,
                ttl_resolver=_box_ttl_resolver,
            )
            resp = jsonify(result)
            if _is_nba_game_final(game_id, cache):
                resp.headers['X-Airball-Cache-Profile'] = 'final'
            return resp
        except Exception as e:
            print("ERROR nba boxscore:", e)
            return jsonify({'home': [], 'away': []})

    # --- CIR Live Player Ratings ---
    @app.route('/api/nba/games/<game_id>/ratings')
    @app.route('/api/games/<game_id>/ratings', endpoint='legacy_ratings')
    def nba_ratings(game_id):
        if not SAFE_SLUG_REGEX.match(game_id or ''):
            return jsonify({'error': 'Invalid game ID'}), 400
        try:
            snapshot = compute_nba_cir_snapshot(game_id, cache)
            if snapshot is None:
                return jsonify({'error': 'Ratings snapshot not found', 'game_id': game_id}), 404
            resp = jsonify(snapshot)
            if cache.get(f'nba:cir_final_v1_{game_id}') is not None:
                resp.headers['X-Airball-Cache-Profile'] = 'final'
            return resp, 200
        except ProviderUnavailableError:
            return jsonify({'error': 'NBA ratings temporarily unavailable', 'game_id': game_id}), 503
        except ValueError:
            return jsonify({'error': 'Ratings snapshot not found', 'game_id': game_id}), 404
        except Exception as e:
            print(f"ERROR nba ratings {game_id}:", e)
            return jsonify({'error': 'Ratings snapshot not found', 'game_id': game_id}), 404

    # --- Standings ---
    @app.route('/api/nba/standings')
    @app.route('/api/standings')
    def nba_standings():
        try:
            data = cache.get_with_swr('nba:standings', lambda: compute_standings(cache), ttl=300, swr_ttl=3600)
            if cache.get('nba:byathlete_stats_v1') is None:
                threading.Thread(target=lambda: _get_byathlete_stats_map(cache), daemon=True).start()
            return jsonify(data)
        except Exception as e:
            print("ERROR nba standings:", e)
            return jsonify({'Eastern': [], 'Western': []})

    # --- Players ---
    @app.route('/api/nba/players')
    @app.route('/api/players')
    def nba_players():
        search_query = request.args.get('search') or request.args.get('q')
        if search_query:
            try:
                from backend.adapters.balldontlie import get_players
                cleaned = search_query.strip().lower()
                cache_key = f'nba:players_search_{cleaned}'
                cached = cache.get(cache_key)
                if cached is not None:
                    return jsonify(cached)
                bdl_res = get_players(search=search_query, per_page=50)
                players = bdl_res.get('data', [])
                cache.set(cache_key, players, ttl=300, swr_ttl=86400)
                return jsonify(players)
            except Exception as e:
                print(f"ERROR searching nba players with BallDontLie: {e}")
        try:
            data = cache.get_with_swr('nba:players', compute_players, ttl=1800, swr_ttl=86400)
            return jsonify(data)
        except Exception as e:
            print("ERROR nba players:", e)
            return jsonify([])

    # --- Player Detail ---
    @app.route('/api/nba/players/<int:player_id>')
    @app.route('/api/players/<int:player_id>')
    def nba_player_detail(player_id):
        cache_key = f'nba:player_detail_{player_id}'
        cached = cache.get(cache_key)
        if cached is not None:
            return jsonify(cached)
        try:
            from backend.adapters.balldontlie import get_player_by_id
            player = get_player_by_id(player_id)
            if player:
                cache.set(cache_key, player, ttl=1800, swr_ttl=86400)
                return jsonify(player)
            return jsonify({'error': 'Player not found'}), 404
        except Exception as e:
            print(f"ERROR nba player detail {player_id}:", e)
            return jsonify({'error': 'Failed to fetch player details'}), 500

    # --- Stats Leaders ---
    @app.route('/api/nba/stats/leaders')
    @app.route('/api/stats/leaders')
    def nba_stats_leaders():
        try:
            data = cache.get_with_swr('nba:stats_leaders', compute_stats_leaders, ttl=1800, swr_ttl=86400)
            return jsonify(data)
        except Exception as e:
            print("ERROR nba stats leaders:", e)
            return jsonify({'Points': [], 'Rebounds': [], 'Assists': [], 'Steals': [], 'Blocks': []})

    # --- Seasons ---
    @app.route('/api/nba/seasons')
    @app.route('/api/seasons')
    def nba_seasons():
        base_seasons = [
            {'year': '2025-26', 'champion': 'Boston Celtics', 'mvp': 'Jayson Tatum', 'status': 'Completed', 'games': 1230, 'teams': 30},
            {'year': '2024-25', 'champion': 'Oklahoma City Thunder', 'mvp': 'Nikola Jokić', 'status': 'Completed', 'games': 1230, 'teams': 30},
            {'year': '2023-24', 'champion': 'Boston Celtics', 'mvp': 'Nikola Jokić', 'status': 'Completed', 'games': 1230, 'teams': 30},
            {'year': '2022-23', 'champion': 'Denver Nuggets', 'mvp': 'Joel Embiid', 'status': 'Completed', 'games': 1230, 'teams': 30},
            {'year': '2021-22', 'champion': 'Golden State Warriors', 'mvp': 'Nikola Jokić', 'status': 'Completed', 'games': 1230, 'teams': 30},
            {'year': '2020-21', 'champion': 'Milwaukee Bucks', 'mvp': 'Nikola Jokić', 'status': 'Completed', 'games': 1080, 'teams': 30},
            {'year': '2019-20', 'champion': 'Los Angeles Lakers', 'mvp': 'Giannis Antetokounmpo', 'status': 'Completed', 'games': 971, 'teams': 30},
            {'year': '2018-19', 'champion': 'Toronto Raptors', 'mvp': 'Giannis Antetokounmpo', 'status': 'Completed', 'games': 1230, 'teams': 30},
            {'year': '2017-18', 'champion': 'Golden State Warriors', 'mvp': 'James Harden', 'status': 'Completed', 'games': 1230, 'teams': 30},
            {'year': '2016-17', 'champion': 'Golden State Warriors', 'mvp': 'Russell Westbrook', 'status': 'Completed', 'games': 1230, 'teams': 30},
            {'year': '2015-16', 'champion': 'Cleveland Cavaliers', 'mvp': 'Stephen Curry', 'status': 'Completed', 'games': 1230, 'teams': 30},
        ]

        now = datetime.datetime.now()
        current_year = now.year if now.month >= 10 else now.year - 1
        next_year_short = str(current_year + 1)[-2:]
        current_season_str = f"{current_year}-{next_year_short}"

        if not any(s['year'] == current_season_str for s in base_seasons):
            base_seasons.insert(0, {'year': current_season_str, 'champion': 'TBD', 'mvp': 'TBD', 'status': 'In Progress', 'games': 1230, 'teams': 30})
        else:
            for s in base_seasons:
                if s['year'] == current_season_str:
                    s['status'] = 'In Progress'

        return jsonify(base_seasons)

    # --- Games List ---
    @app.route('/api/nba/games')
    @app.route('/api/games')
    def nba_games_list():
        try:
            data = cache.get_with_swr(GAMES_LIST_CACHE_KEY, compute_games_list, ttl=300, swr_ttl=900)
            return jsonify(data)
        except ProviderUnavailableError as e:
            print("ERROR nba games list: provider unavailable:", e)
            response = jsonify({
                'error': 'NBA games list temporarily unavailable',
                'temporary_unavailable': True,
                'games': [],
            })
            response.headers['Retry-After'] = '30'
            return response, 503
        except Exception as e:
            print("ERROR nba games list:", e)
            return jsonify({'error': 'Failed to fetch games list', 'games': []}), 500

    # --- Team Info ---
    @app.route('/api/nba/team/<abbr>/info')
    @app.route('/api/team/<abbr>/info')
    def nba_team_info(abbr):
        abbr = abbr.upper()
        team_id = TEAM_IDS.get(abbr)
        if not team_id:
            return jsonify({'error': 'Team not found'}), 404
        cache_key = f'nba:team_info_v2_{abbr}'

        def _compute_team_info():
            espn_abbr = normalize_abbr_to_espn(abbr)
            team_record = {}
            try:
                d = _get_standings_raw(cache)
            except Exception as standings_err:
                print(f'WARN nba standings_raw for {abbr}:', standings_err)
                d = None

            for conf in (d or {}).get('children', []):
                conf_name = 'Eastern' if 'Eastern' in conf.get('name', '') else 'Western'
                for tm in conf.get('standings', {}).get('entries', []):
                    if tm.get('team', {}).get('abbreviation') == espn_abbr:
                        stat_entries = tm.get('stats', [])
                        stats = {s.get('name'): s.get('displayValue', '') for s in stat_entries if s.get('name')}
                        rank = 0
                        for s in stat_entries:
                            if s.get('type') == 'playoffseed':
                                rank = _safe_int(s.get('value', 0))
                                break
                        l10 = next((s['displayValue'] for s in stat_entries if s.get('id') == '901'), '0-0')
                        wins = _safe_int(stats.get('wins', 0))
                        losses = _safe_int(stats.get('losses', 0))
                        avgs = _extract_team_season_averages(stat_entries, wins=wins, losses=losses)
                        team_record = {
                            'conference': conf_name, 'rank': rank,
                            'wins': wins, 'losses': losses,
                            'pct': stats.get('winPercent', '.000'), 'streak': stats.get('streak', '-'),
                            'last10': l10, 'gb': stats.get('gamesBehind', '-'),
                            **avgs,
                        }
                        break
                if team_record:
                    break

            # Fallback to normalized cached standings if raw standings failed or omitted team
            if not team_record:
                cached_standings = cache.get('nba:standings')
                if isinstance(cached_standings, dict):
                    for conf_name in ('Eastern', 'Western'):
                        for entry in cached_standings.get(conf_name, []) or []:
                            if entry.get('abbr') == abbr:
                                team_record = {
                                    'conference': conf_name,
                                    'rank': entry.get('rank', 0),
                                    'wins': entry.get('wins', 0),
                                    'losses': entry.get('losses', 0),
                                    'pct': entry.get('pct', '.000'),
                                    'streak': entry.get('streak', '-'),
                                    'last10': entry.get('last10', '0-0'),
                                    'gb': entry.get('gb', '-'),
                                }
                                break
                        if team_record:
                            break

            # Fallback to team profile record stats if standings omitted record or scoring averages
            if 'wins' not in team_record or team_record.get('ppg') is None or team_record.get('oppPpg') is None:
                try:
                    team_url = f'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/{team_id}'
                    team_payload = session.get(team_url, timeout=8).json()
                    record_items = ((team_payload.get('team') or {}).get('record') or {}).get('items') or []
                    if record_items:
                        rec_stats = record_items[0].get('stats', []) or []
                        if 'wins' not in team_record:
                            rec_map = {s.get('name'): s for s in rec_stats if s.get('name')}
                            if 'wins' in rec_map or 'losses' in rec_map:
                                w = _safe_int(rec_map.get('wins', {}).get('value', rec_map.get('wins', {}).get('displayValue')), 0)
                                l = _safe_int(rec_map.get('losses', {}).get('value', rec_map.get('losses', {}).get('displayValue')), 0)
                                pct_entry = rec_map.get('winPercent', {})
                                pct_val = pct_entry.get('displayValue')
                                if not pct_val:
                                    pct_num = _safe_float(pct_entry.get('value'))
                                    if pct_num is None and (w + l) > 0:
                                        pct_num = w / (w + l)
                                    pct_val = f'{pct_num:.3f}'.lstrip('0') if pct_num is not None else '.000'
                                team_record['wins'] = w
                                team_record['losses'] = l
                                team_record['pct'] = pct_val
                        fallback_avgs = _extract_team_season_averages(
                            rec_stats,
                            wins=team_record.get('wins', 0),
                            losses=team_record.get('losses', 0),
                        )
                        for key in ('ppg', 'oppPpg', 'diff'):
                            if team_record.get(key) is None and fallback_avgs.get(key) is not None:
                                team_record[key] = fallback_avgs[key]
                except Exception:
                    pass

            if 'wins' not in team_record:
                return None

            return {
                'abbr': abbr,
                'name': TEAM_FULL_NAMES.get(abbr, abbr),
                'color': TEAM_COLORS.get(abbr, '#1d3557'),
                **team_record,
            }

        try:
            result = cache.get_with_swr(cache_key, _compute_team_info, ttl=300, swr_ttl=3600)
            if result is None:
                return jsonify({'error': 'Team info temporarily unavailable'}), 503
            return jsonify(result)
        except Exception as e:
            print(f'ERROR nba team info {abbr}:', e)
            return jsonify({'error': 'Team info temporarily unavailable'}), 503

    # --- Team Schedule ---
    @app.route('/api/nba/team/<abbr>/schedule')
    @app.route('/api/team/<abbr>/schedule')
    def nba_team_schedule(abbr):
        abbr = abbr.upper()
        team_id = TEAM_IDS.get(abbr)
        if not team_id:
            return jsonify({'error': 'Team not found'}), 404
        cache_key = f'nba:team_sched_{abbr}'

        def _compute_team_schedule():
            url = f'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/{team_id}/schedule'
            d = session.get(url, timeout=15).json()
            games = []
            for ev in d.get('events', []):
                comp = ev.get('competitions', [{}])[0]
                competitors = comp.get('competitors', [])
                if len(competitors) < 2:
                    continue
                home = next((c for c in competitors if c.get('homeAway') == 'home'), competitors[0])
                away = next((c for c in competitors if c.get('homeAway') == 'away'), competitors[1])
                is_done = comp.get('status', {}).get('type', {}).get('completed', False)
                hs, asc = 0, 0
                if is_done:
                    sv_h = home.get('score')
                    sv_a = away.get('score')
                    hs = int(sv_h.get('value', 0)) if isinstance(sv_h, dict) else int(sv_h or 0)
                    asc = int(sv_a.get('value', 0)) if isinstance(sv_a, dict) else int(sv_a or 0)
                h_ab = normalize_abbr_to_app(home.get('team', {}).get('abbreviation', ''))
                a_ab = normalize_abbr_to_app(away.get('team', {}).get('abbreviation', ''))
                result = None
                if is_done:
                    is_home = h_ab == abbr
                    if hs == asc:
                        result = 'T'
                    elif (hs > asc if is_home else asc > hs):
                        result = 'W'
                    else:
                        result = 'L'
                ev_date = ev.get('date', '') or comp.get('date', '')
                games.append({
                    'id': ev.get('id'), 'date': ev_date.split('T')[0] if ev_date else '',
                    'isoDate': ev_date, 'startTime': ev_date,
                    'home': home.get('team', {}).get('shortDisplayName', ''),
                    'away': away.get('team', {}).get('shortDisplayName', ''),
                    'homeAbbr': h_ab, 'awayAbbr': a_ab, 'homeScore': hs, 'awayScore': asc,
                    'status': _map_game_status((comp.get('status') or {}).get('type') or (ev.get('status') or {}).get('type') or {}),
                    'arena': (comp.get('venue') or {}).get('fullName', 'NBA Arena'), 'result': result,
                })
            games.sort(key=lambda x: x['isoDate'] or x['date'], reverse=True)
            return games

        try:
            games = cache.get_with_swr(cache_key, _compute_team_schedule, ttl=120, swr_ttl=1800)
            return jsonify(games)
        except Exception as e:
            print(f'ERROR nba team schedule {abbr}:', e)
            return jsonify([])

    # --- Team Roster ---
    @app.route('/api/nba/team/<abbr>/roster')
    @app.route('/api/team/<abbr>/roster')
    def nba_team_roster(abbr):
        abbr = abbr.upper()
        team_id = TEAM_IDS.get(abbr)
        if not team_id:
            return jsonify({'error': 'Team not found'}), 404
        cache_key = f'nba:team_roster_v2_{abbr}'

        def _compute_team_roster():
            def _extract_athletes(raw_list):
                flat = []
                for item in (raw_list or []):
                    if isinstance(item, dict) and isinstance(item.get('items'), list):
                        flat.extend(a for a in item['items'] if isinstance(a, dict))
                    elif isinstance(item, dict):
                        flat.append(item)
                return flat

            def _fetch_roster_athletes():
                last_err = None
                extracted = []
                try:
                    url = f'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/{team_id}/roster'
                    d = session.get(url, timeout=15).json()
                    extracted = _extract_athletes((d or {}).get('athletes'))
                except Exception as err:
                    last_err = err
                if not extracted:
                    try:
                        fallback_url = f'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/{team_id}?enable=roster,stats'
                        payload = session.get(fallback_url, timeout=15).json()
                        extracted = _extract_athletes(((payload or {}).get('team') or {}).get('athletes'))
                    except Exception as err2:
                        last_err = err2
                return extracted, last_err

            with concurrent.futures.ThreadPoolExecutor(max_workers=2) as executor:
                roster_future = executor.submit(_fetch_roster_athletes)
                stats_future = executor.submit(_get_byathlete_stats_map, cache)
                athletes, roster_error = roster_future.result()
                try:
                    byathlete_stats = stats_future.result() if athletes else {}
                except Exception:
                    byathlete_stats = {}

            if not athletes and roster_error is not None:
                raise ProviderUnavailableError('Team roster temporarily unavailable')

            missing_ids = []
            hydrated_stats = {}

            for ath in athletes:
                ath_id = str(ath.get('id')) if ath.get('id') is not None else ''
                embedded = _parse_overview_statistics(ath.get('statistics'))
                if embedded:
                    hydrated_stats[ath_id] = embedded
                elif ath_id and ath_id in byathlete_stats:
                    hydrated_stats[ath_id] = byathlete_stats[ath_id]
                elif ath_id:
                    missing_ids.append(ath_id)

            if missing_ids:
                executor = concurrent.futures.ThreadPoolExecutor(max_workers=6)
                try:
                    future_map = {
                        executor.submit(_fetch_athlete_overview_stats, aid): aid
                        for aid in missing_ids
                    }
                    try:
                        for fut in concurrent.futures.as_completed(future_map, timeout=2.5):
                            aid = future_map[fut]
                            try:
                                stat_line = fut.result()
                                if stat_line:
                                    hydrated_stats[aid] = stat_line
                            except Exception:
                                pass
                    except concurrent.futures.TimeoutError:
                        pass
                finally:
                    executor.shutdown(wait=False, cancel_futures=True)

            players = []
            for ath in athletes:
                ath_id = ath.get('id')
                ath_key = str(ath_id) if ath_id is not None else ''
                pos = ath.get('position', {})
                pos_abbr = pos.get('abbreviation', 'N/A') if isinstance(pos, dict) else 'N/A'
                exp = ath.get('experience', {})
                exp_years = exp.get('years', 0) if isinstance(exp, dict) else 0
                stat_line = hydrated_stats.get(ath_key) or {}
                players.append({
                    'id': ath_id, 'name': ath.get('displayName', ''),
                    'number': ath.get('jersey', ''), 'pos': pos_abbr,
                    'height': ath.get('displayHeight', ''), 'weight': ath.get('displayWeight', ''),
                    'age': ath.get('age', ''), 'experience': exp_years,
                    'ppg': stat_line.get('ppg'),
                    'rpg': stat_line.get('rpg'),
                    'apg': stat_line.get('apg'),
                    'fgPct': stat_line.get('fgPct'),
                    'fg3Pct': stat_line.get('fg3Pct'),
                    'ftPct': stat_line.get('ftPct'),
                })
            # Return None when empty so SWR never poisons the cache with []
            return players or None

        try:
            players = cache.get_with_swr(cache_key, _compute_team_roster, ttl=600, swr_ttl=86400)
            return jsonify(players if players is not None else [])
        except Exception as e:
            print(f'ERROR nba team roster {abbr}:', e)
            return jsonify({'error': 'Team roster temporarily unavailable'}), 503

    # Prewarm function
    def prewarm_nba():
        today_games = None
        tasks = [
            ('nba:today_games', lambda: compute_today_games(cache), 20, 300),
            ('nba:stats_leaders', compute_stats_leaders, 1800, 86400),
            (GAMES_LIST_CACHE_KEY, compute_games_list, 300, 900),
            ('nba:standings', lambda: compute_standings(cache), 300, 3600),
        ]
        for key, fn, ttl, swr_ttl in tasks:
            try:
                val = fn()
                if val:
                    cache.set(key, val, ttl=ttl, swr_ttl=swr_ttl)
                    if key == 'nba:today_games':
                        today_games = val
            except Exception as e:
                print(f"[PREWARM-NBA] Notice: could not pre-warm {key}: {e}")

        if isinstance(today_games, list):
            candidates = [
                g for g in today_games
                if isinstance(g, dict)
                and str(g.get('status', '')).upper() in ('LIVE', 'FINAL')
                and SAFE_SLUG_REGEX.match(str(g.get('id', '')))
                and not str(g.get('id', '')).startswith('bundled-')
            ][:3]
            for game in candidates:
                gid = str(game['id'])
                try:
                    bundle = build_nba_game_details_bundle(gid, cache)
                    ttl, swr_ttl = _nba_bundle_ttl_resolver(bundle)
                    if ttl > 0 or swr_ttl > 0:
                        cache.set(f'nba:details_v1_{gid}', bundle, ttl=ttl, swr_ttl=swr_ttl)
                except Exception as e:
                    print(f"[PREWARM-NBA] Notice: could not pre-warm details for {gid}: {e}")

    return prewarm_nba
