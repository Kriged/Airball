"""
ESPN NBA Adapter
Provides all NBA-specific data fetching logic and route registration.
Extracted from the original monolithic app.py.
"""
import datetime
import re
from flask import jsonify, request
from backend.core.provider_client import ProviderUnavailableError, session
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
    )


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

    all_events = []
    seen_ids = set()
    successful_fetches = 0
    for ed in espn_dates:
        url = f"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates={ed}"
        try:
            res = session.get(url, timeout=10).json()
            successful_fetches += 1
            for ev in res.get('events', []):
                if ev.get('id') not in seen_ids:
                    seen_ids.add(ev.get('id'))
                    all_events.append(ev)
        except Exception as e:
            print(f"Warning: Failed to fetch scoreboard for {ed}: {e}")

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



def compute_standings():
    d = session.get('https://site.api.espn.com/apis/v2/sports/basketball/nba/standings', timeout=10).json()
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


def register_routes(app, cache):
    """Register all NBA API routes under /api/nba/... and legacy /api/... aliases."""

    # --- Today's games ---
    @app.route('/api/nba/games/today')
    @app.route('/api/games/today')
    def nba_today_games():
        date_param = request.args.get('date')
        tz_param = request.args.get('tz')
        try:
            if not date_param and not tz_param:
                cache_key = 'nba:today_games'
            elif date_param and not tz_param:
                cache_key = f'nba:games_by_date_{date_param}'
            else:
                cache_key = f'nba:games_{date_param or "today"}_{tz_param}'

            data = cache.get_with_swr(
                cache_key,
                lambda: compute_today_games(cache, date_str=date_param, tz_name=tz_param),
                ttl=20,
                swr_ttl=300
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

    # --- Single game detail ---
    @app.route('/api/nba/games/<game_id>')
    @app.route('/api/games/<game_id>', endpoint='legacy_game_detail')
    def nba_single_game(game_id):
        # Versioned key invalidates detail payloads cached before line scores
        # were included in the normalized game response.
        cache_key = f'nba:game_detail_v2_{game_id}'
        cached = cache.get(cache_key)
        if cached is not None:
            return jsonify(cached)
        try:
            d = _get_game_summary(game_id, cache)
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
            game_data = {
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
            cache.set(cache_key, game_data, ttl=15 if status == 'LIVE' else 3600, swr_ttl=86400)
            return jsonify(game_data)
        except Exception as e:
            print(f"ERROR nba_single_game {game_id}:", e)
            return jsonify({'error': 'Game not found'}), 404

    # --- Play-by-play ---
    @app.route('/api/nba/games/<game_id>/playbyplay')
    @app.route('/api/games/<game_id>/playbyplay', endpoint='legacy_pbp')
    def nba_playbyplay(game_id):
        cache_key = f'nba:pbp_{game_id}'
        cached = cache.get(cache_key)
        if cached is not None:
            return jsonify(cached)
        try:
            d = _get_game_summary(game_id, cache)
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
            cache.set(cache_key, mapped_actions, ttl=15, swr_ttl=600)
            return jsonify(mapped_actions)
        except Exception as e:
            print("ERROR nba playbyplay:", e)
            return jsonify([])

    # --- Shot Chart Data ---
    @app.route('/api/nba/games/<game_id>/shots')
    @app.route('/api/games/<game_id>/shots', endpoint='legacy_shots')
    def nba_shots(game_id):
        cache_key = f'nba:shots_{game_id}'
        cached = cache.get(cache_key)
        if cached is not None:
            return jsonify(cached)
        try:
            d = _get_game_summary(game_id, cache)

            # Build athlete ID -> name/team lookup from boxscore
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
                # Filter out invalid sentinel coordinates
                if espn_x is None or espn_y is None or espn_x < -1000 or espn_y < -1000:
                    continue

                # Map ESPN coordinates (0-50 grid, basket at ~25,0)
                # to SVG viewBox (0-500 x 0-470, basket at 250,56)
                svg_x = espn_x * 10       # 0-50 → 0-500
                svg_y = espn_y * 8 + 56   # 0-50 → 56-456

                # Clamp to viewBox
                svg_x = max(15, min(485, svg_x))
                svg_y = max(15, min(455, svg_y))

                # Resolve player name and team
                participants = play.get('participants') or []
                player_id = (participants[0].get('athlete') or {}).get('id') if participants else None
                player_info = athlete_map.get(player_id, {})
                player_name = player_info.get('name', 'Unknown')
                team_abbr = player_info.get('team_abbr', '')
                team_id = play.get('team', {}).get('id', '')
                team_side = team_id_to_side.get(team_id, 'HOME')

                pts_attempted = play.get('pointsAttempted', 2)
                shot_type_text = play.get('type', {}).get('text', 'Shot')
                if pts_attempted == 3:
                    shot_type = f"3PT {shot_type_text}"
                else:
                    shot_type = shot_type_text

                # Parse distance from play text (e.g. "6-foot", "25-foot")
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

            cache.set(cache_key, shots, ttl=20, swr_ttl=600)
            return jsonify(shots)
        except Exception as e:
            print(f"ERROR nba shots {game_id}:", e)
            return jsonify([])

    # --- Box Score ---
    @app.route('/api/nba/games/<game_id>/boxscore')
    @app.route('/api/games/<game_id>/boxscore', endpoint='legacy_boxscore')
    def nba_boxscore(game_id):
        cache_key = f'nba:box_{game_id}'
        cached = cache.get(cache_key)
        if cached is not None:
            return jsonify(cached)
        try:
            d = _get_game_summary(game_id, cache)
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
                    if ath.get('didNotPlay'): continue
                    stats_arr = ath.get('stats', [])
                    if not stats_arr: continue
                    athlete_info = ath.get('athlete') or {}
                    player_id = athlete_info.get('id')
                    player_name = athlete_info.get('displayName', 'Unknown')
                    fgm, fga = split_stat(stats_arr, 'FG')
                    three_pm, three_pa = split_stat(stats_arr, '3PT', '3P')
                    ftm, fta = split_stat(stats_arr, 'FT')
                    mapped.append({
                        'id': str(player_id) if player_id is not None else f"{team_side}-{player_name}-{idx}",
                        'name': player_name,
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
            cache.set(cache_key, result, ttl=20, swr_ttl=1200)
            return jsonify(result)
        except Exception as e:
            print("ERROR nba boxscore:", e)
            return jsonify({'home': [], 'away': []})

    # --- Standings ---
    @app.route('/api/nba/standings')
    @app.route('/api/standings')
    def nba_standings():
        try:
            data = cache.get_with_swr('nba:standings', compute_standings, ttl=300, swr_ttl=3600)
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
        cache_key = f'nba:team_info_{abbr}'
        cached = cache.get(cache_key)
        if cached is not None:
            return jsonify(cached)
        try:
            espn_abbr = normalize_abbr_to_espn(abbr)
            d = session.get('https://site.api.espn.com/apis/v2/sports/basketball/nba/standings', timeout=10).json()
            team_record = {}
            for conf in d.get('children', []):
                conf_name = 'Eastern' if 'Eastern' in conf['name'] else 'Western'
                for tm in conf['standings']['entries']:
                    if tm['team']['abbreviation'] == espn_abbr:
                        stats = {s['name']: s['displayValue'] for s in tm['stats']}
                        rank = 0
                        for s in tm.get('stats', []):
                            if s.get('type') == 'playoffseed':
                                rank = _safe_int(s.get('value', 0))
                                break
                        l10 = next((s['displayValue'] for s in tm.get('stats', []) if s.get('id') == '901'), '0-0')
                        team_record = {
                            'conference': conf_name, 'rank': rank,
                            'wins': _safe_int(stats.get('wins', 0)), 'losses': _safe_int(stats.get('losses', 0)),
                            'pct': stats.get('winPercent', '.000'), 'streak': stats.get('streak', '-'),
                            'last10': l10, 'gb': stats.get('gamesBehind', '-'),
                        }
                        break
            result = {'abbr': abbr, 'name': TEAM_FULL_NAMES.get(abbr, abbr), 'color': TEAM_COLORS.get(abbr, '#1d3557'), **team_record}
            cache.set(cache_key, result, ttl=300, swr_ttl=3600)
            return jsonify(result)
        except Exception as e:
            print(f'ERROR nba team info {abbr}:', e)
            return jsonify({'abbr': abbr, 'name': TEAM_FULL_NAMES.get(abbr, abbr), 'color': TEAM_COLORS.get(abbr, '#1d3557')})

    # --- Team Schedule ---
    @app.route('/api/nba/team/<abbr>/schedule')
    @app.route('/api/team/<abbr>/schedule')
    def nba_team_schedule(abbr):
        abbr = abbr.upper()
        team_id = TEAM_IDS.get(abbr)
        if not team_id:
            return jsonify({'error': 'Team not found'}), 404
        cache_key = f'nba:team_sched_{abbr}'
        cached = cache.get(cache_key)
        if cached is not None:
            return jsonify(cached)
        try:
            url = f'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/{team_id}/schedule'
            d = session.get(url, timeout=15).json()
            games = []
            for ev in d.get('events', []):
                comp = ev.get('competitions', [{}])[0]
                competitors = comp.get('competitors', [])
                if len(competitors) < 2: continue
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
                    if hs == asc: result = 'T'
                    elif (hs > asc if is_home else asc > hs): result = 'W'
                    else: result = 'L'
                ev_date = ev.get('date', '') or comp.get('date', '')
                games.append({
                    'id': ev.get('id'), 'date': ev_date.split('T')[0] if ev_date else '',
                    'isoDate': ev_date, 'startTime': ev_date,
                    'home': home.get('team', {}).get('shortDisplayName', ''),
                    'away': away.get('team', {}).get('shortDisplayName', ''),
                    'homeAbbr': h_ab, 'awayAbbr': a_ab, 'homeScore': hs, 'awayScore': asc,
                    'status': 'FINAL' if is_done else 'UPCOMING',
                    'arena': (comp.get('venue') or {}).get('fullName', 'NBA Arena'), 'result': result,
                })
            games.sort(key=lambda x: x['date'], reverse=True)
            cache.set(cache_key, games, ttl=120, swr_ttl=1800)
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
        cache_key = f'nba:team_roster_{abbr}'
        cached = cache.get(cache_key)
        if cached is not None:
            return jsonify(cached)
        try:
            url = f'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/{team_id}/roster'
            d = session.get(url, timeout=15).json()
            players = []
            for ath in d.get('athletes', []):
                pos = ath.get('position', {})
                pos_abbr = pos.get('abbreviation', 'N/A') if isinstance(pos, dict) else 'N/A'
                exp = ath.get('experience', {})
                exp_years = exp.get('years', 0) if isinstance(exp, dict) else 0
                players.append({
                    'id': ath.get('id'), 'name': ath.get('displayName', ''),
                    'number': ath.get('jersey', ''), 'pos': pos_abbr,
                    'height': ath.get('displayHeight', ''), 'weight': ath.get('displayWeight', ''),
                    'age': ath.get('age', ''), 'experience': exp_years,
                })
            cache.set(cache_key, players, ttl=600, swr_ttl=86400)
            return jsonify(players)
        except Exception as e:
            print(f'ERROR nba team roster {abbr}:', e)
            return jsonify([])

    # Prewarm function
    def prewarm_nba():
        tasks = [
            ('nba:today_games', lambda: compute_today_games(cache), 20, 300),
            ('nba:stats_leaders', compute_stats_leaders, 1800, 86400),
            (GAMES_LIST_CACHE_KEY, compute_games_list, 300, 900),
            ('nba:standings', compute_standings, 300, 3600),
        ]
        for key, fn, ttl, swr_ttl in tasks:
            try:
                val = fn()
                if val:
                    cache.set(key, val, ttl=ttl, swr_ttl=swr_ttl)
            except Exception as e:
                print(f"[PREWARM-NBA] Notice: could not pre-warm {key}: {e}")

    return prewarm_nba
