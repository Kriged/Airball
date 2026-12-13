"""
ESPN NFL Adapter
Provides NFL-specific data fetching logic and route registration.
Uses ESPN's football/nfl API endpoints.
"""
import datetime
from flask import jsonify, request
from backend.core.provider_client import session


NFL_TEAM_COLORS = {
    'ARI': '#97233F', 'ATL': '#A71930', 'BAL': '#241773', 'BUF': '#00338D',
    'CAR': '#0085CA', 'CHI': '#0B162A', 'CIN': '#FB4F14', 'CLE': '#311D00',
    'DAL': '#041E42', 'DEN': '#FB4F14', 'DET': '#0076B6', 'GB': '#203731',
    'HOU': '#03202F', 'IND': '#002C5F', 'JAX': '#006778', 'KC': '#E31837',
    'LV': '#000000', 'LAC': '#0080C6', 'LAR': '#003594', 'MIA': '#008E97',
    'MIN': '#4F2683', 'NE': '#002244', 'NO': '#D3BC8D', 'NYG': '#0B2265',
    'NYJ': '#125740', 'PHI': '#004C54', 'PIT': '#FFB612', 'SF': '#AA0000',
    'SEA': '#002244', 'TB': '#D50A0A', 'TEN': '#0C2340', 'WSH': '#773141',
}

NFL_TEAM_IDS = {
    'ARI': '22', 'ATL': '1', 'BAL': '33', 'BUF': '2', 'CAR': '29', 'CHI': '3',
    'CIN': '4', 'CLE': '5', 'DAL': '6', 'DEN': '7', 'DET': '8', 'GB': '9',
    'HOU': '34', 'IND': '11', 'JAX': '30', 'KC': '12', 'LV': '13', 'LAC': '24',
    'LAR': '14', 'MIA': '15', 'MIN': '16', 'NE': '17', 'NO': '18', 'NYG': '19',
    'NYJ': '20', 'PHI': '21', 'PIT': '23', 'SF': '25', 'SEA': '26', 'TB': '27',
    'TEN': '10', 'WSH': '28',
}

NFL_TEAM_FULL_NAMES = {
    'ARI': 'Arizona Cardinals', 'ATL': 'Atlanta Falcons', 'BAL': 'Baltimore Ravens',
    'BUF': 'Buffalo Bills', 'CAR': 'Carolina Panthers', 'CHI': 'Chicago Bears',
    'CIN': 'Cincinnati Bengals', 'CLE': 'Cleveland Browns', 'DAL': 'Dallas Cowboys',
    'DEN': 'Denver Broncos', 'DET': 'Detroit Lions', 'GB': 'Green Bay Packers',
    'HOU': 'Houston Texans', 'IND': 'Indianapolis Colts', 'JAX': 'Jacksonville Jaguars',
    'KC': 'Kansas City Chiefs', 'LV': 'Las Vegas Raiders', 'LAC': 'Los Angeles Chargers',
    'LAR': 'Los Angeles Rams', 'MIA': 'Miami Dolphins', 'MIN': 'Minnesota Vikings',
    'NE': 'New England Patriots', 'NO': 'New Orleans Saints', 'NYG': 'New York Giants',
    'NYJ': 'New York Jets', 'PHI': 'Philadelphia Eagles', 'PIT': 'Pittsburgh Steelers',
    'SF': 'San Francisco 49ers', 'SEA': 'Seattle Seahawks', 'TB': 'Tampa Bay Buccaneers',
    'TEN': 'Tennessee Titans', 'WSH': 'Washington Commanders',
}

NFL_TEAM_CONFERENCES = {
    'BAL': 'AFC', 'BUF': 'AFC', 'CIN': 'AFC', 'CLE': 'AFC',
    'DEN': 'AFC', 'HOU': 'AFC', 'IND': 'AFC', 'JAX': 'AFC',
    'KC': 'AFC', 'LAC': 'AFC', 'LV': 'AFC', 'MIA': 'AFC',
    'NE': 'AFC', 'NYJ': 'AFC', 'PIT': 'AFC', 'TEN': 'AFC',
    'ARI': 'NFC', 'ATL': 'NFC', 'CAR': 'NFC', 'CHI': 'NFC',
    'DAL': 'NFC', 'DET': 'NFC', 'GB': 'NFC', 'LAR': 'NFC',
    'MIN': 'NFC', 'NO': 'NFC', 'NYG': 'NFC', 'PHI': 'NFC',
    'SEA': 'NFC', 'SF': 'NFC', 'TB': 'NFC', 'WSH': 'NFC',
    'WAS': 'NFC',
}

NFL_BASE = "https://site.api.espn.com/apis/site/v2/sports/football/nfl"
NFL_V2_BASE = "https://site.api.espn.com/apis/v2/sports/football/nfl"
NFL_WEB_BASE = "https://site.web.api.espn.com/apis/common/v3/sports/football/nfl"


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


def _safe_num(value, default=0):
    """Parse int when whole, float when fractional, else default."""
    try:
        num = float(value)
        return int(num) if num.is_integer() else num
    except (TypeError, ValueError):
        return default


def _parse_stat_num(val):
    """Parse a team stat displayValue into float or None when non-numeric."""
    if val is None or val == '':
        return None
    if isinstance(val, (int, float)):
        return float(val)
    s = str(val).strip().replace(',', '')
    try:
        return float(s)
    except ValueError:
        return None


def _get_conference(abbr):
    return NFL_TEAM_CONFERENCES.get((abbr or '').upper(), '')


def _extract_record(competitor):
    """Extract overall record summary from ESPN competitor records list."""
    records = (competitor or {}).get('records') or (competitor or {}).get('record') or []
    if not isinstance(records, list) or not records:
        return ''
    for rec in records:
        if isinstance(rec, dict) and (rec.get('type') == 'total' or rec.get('name') == 'overall'):
            return rec.get('summary', '') or ''
    first = records[0]
    return (first.get('summary', '') or '') if isinstance(first, dict) else ''


def _extract_quarters_and_ot(linescores):
    """Extract 4 regulation quarter scores and total overtime points from linescores."""
    if not linescores or not isinstance(linescores, list):
        return [], 0
    quarters = [0, 0, 0, 0]
    overtime = 0
    for idx, ls in enumerate(linescores):
        if isinstance(ls, dict):
            raw_period = ls.get('period')
            period = _safe_int(raw_period, idx + 1) if raw_period is not None else (idx + 1)
            val = _extract_score(ls.get('value', ls.get('displayValue', 0)))
        else:
            period = idx + 1
            val = _extract_score(ls)
        if 1 <= period <= 4:
            quarters[period - 1] = val
        elif period > 4:
            overtime += val
    return quarters, overtime


def _extract_broadcast(comp):
    if not isinstance(comp, dict):
        return ''
    direct = comp.get('broadcast')
    if isinstance(direct, str) and direct:
        return direct
    broadcasts = comp.get('broadcasts') or []
    if isinstance(broadcasts, list) and broadcasts:
        first = broadcasts[0]
        if isinstance(first, dict):
            names = first.get('names') or []
            if isinstance(names, list) and names and names[0]:
                return str(names[0])
            media = first.get('media') or {}
            if isinstance(media, dict) and media.get('shortName'):
                return str(media['shortName'])
    return ''


def _optimize_logo_url(url, size=96):
    """Rewrite ESPN teamlogo URLs to sized combiner URLs."""
    if not url or not isinstance(url, str):
        return ''
    if 'a.espncdn.com/combiner/i' in url:
        return url
    prefix = 'https://a.espncdn.com/i/teamlogos/'
    if url.startswith(prefix):
        path = url[len(prefix):]
        return f'https://a.espncdn.com/combiner/i?img=/i/teamlogos/{path}&w={size}&h={size}'
    return url


def _extract_team_logo(team_info, abbr=''):
    raw = ''
    if isinstance(team_info, dict):
        if team_info.get('logo'):
            raw = team_info['logo']
        else:
            logos = team_info.get('logos') or []
            if isinstance(logos, list) and logos and isinstance(logos[0], dict):
                raw = logos[0].get('href', '')
        if not abbr:
            abbr = team_info.get('abbreviation', '')
    if not raw:
        clean_abbr = (abbr or '').strip().lower()
        if clean_abbr == 'was':
            clean_abbr = 'wsh'
        if clean_abbr:
            return f'https://a.espncdn.com/combiner/i?img=/i/teamlogos/nfl/500/scoreboard/{clean_abbr}.png&w=96&h=96'
        return ''
    return _optimize_logo_url(raw)


def _parse_scoreboard_event(ev):
    """Parse a raw ESPN NFL scoreboard event dict into normalized game data."""
    if not isinstance(ev, dict):
        return None
    comps = ev.get('competitions') or []
    if not comps:
        return None
    comp = comps[0] or {}
    competitors = comp.get('competitors') or []
    home_team = next((c for c in competitors if c.get('homeAway') == 'home'), None)
    away_team = next((c for c in competitors if c.get('homeAway') == 'away'), None)
    if not home_team or not away_team:
        return None

    status_obj = ev.get('status') or comp.get('status') or {}
    status_type = status_obj.get('type') or {}
    status = 'UPCOMING'
    if status_type.get('state') == 'in':
        status = 'LIVE'
    elif status_type.get('completed'):
        status = 'FINAL'

    quarter = status_type.get('detail', '')
    time_val = status_obj.get('displayClock', '') if status == 'LIVE' else ('00:00' if status == 'FINAL' else 'Upcoming')

    home_info = home_team.get('team') or {}
    away_info = away_team.get('team') or {}
    home_abbr = home_info.get('abbreviation', '')
    away_abbr = away_info.get('abbreviation', '')
    ev_date = ev.get('date', '') or comp.get('date', '')

    home_quarters, home_ot = _extract_quarters_and_ot(home_team.get('linescores'))
    away_quarters, away_ot = _extract_quarters_and_ot(away_team.get('linescores'))

    raw_sit = comp.get('situation')
    situation = None
    if status == 'LIVE' and isinstance(raw_sit, dict) and raw_sit:
        situation = {
            'downDistanceText': raw_sit.get('downDistanceText', ''),
            'possessionText': raw_sit.get('possessionText', ''),
            'isRedZone': bool(raw_sit.get('isRedZone', False)),
            'possession': raw_sit.get('possession', ''),
        }

    week_obj = ev.get('week')
    week_num = week_obj.get('number') if isinstance(week_obj, dict) else None

    home_color = NFL_TEAM_COLORS.get(home_abbr, NFL_TEAM_COLORS.get('WSH', '#013369') if home_abbr == 'WAS' else '#013369')
    away_color = NFL_TEAM_COLORS.get(away_abbr, NFL_TEAM_COLORS.get('WSH', '#D50A0A') if away_abbr == 'WAS' else '#D50A0A')

    return {
        'id': str(ev.get('id', '')) if ev.get('id') is not None else '',
        'date': ev_date.split('T')[0] if ev_date else '',
        'isoDate': ev_date,
        'startTime': ev_date,
        'home': home_info.get('name') or home_info.get('shortDisplayName') or home_info.get('displayName') or 'Home',
        'away': away_info.get('name') or away_info.get('shortDisplayName') or away_info.get('displayName') or 'Away',
        'homeAbbr': home_abbr,
        'awayAbbr': away_abbr,
        'homeScore': _extract_score(home_team.get('score')),
        'awayScore': _extract_score(away_team.get('score')),
        'homeColor': home_color,
        'awayColor': away_color,
        'homeLogo': _optimize_logo_url(_extract_team_logo(home_info, home_abbr)),
        'awayLogo': _optimize_logo_url(_extract_team_logo(away_info, away_abbr)),
        'homeRecord': _extract_record(home_team),
        'awayRecord': _extract_record(away_team),
        'homeConference': _get_conference(home_abbr),
        'awayConference': _get_conference(away_abbr),
        'homeQuarters': home_quarters,
        'awayQuarters': away_quarters,
        'homeOvertime': home_ot,
        'awayOvertime': away_ot,
        'quarter': quarter,
        'time': time_val,
        'status': status,
        'arena': (comp.get('venue') or {}).get('fullName', 'NFL Stadium'),
        'broadcast': _extract_broadcast(comp),
        'week': week_num,
        'situation': situation,
    }


def compute_nfl_today_games():
    """Fetch today's/this week's NFL games from ESPN scoreboard."""
    url = f"{NFL_BASE}/scoreboard"
    d = session.get(url, timeout=10).json()
    mapped_games = []
    for ev in d.get('events', []):
        parsed = _parse_scoreboard_event(ev)
        if parsed:
            mapped_games.append(parsed)
    return mapped_games


def _fetch_scoreboard_window(days_back, days_forward):
    """Fetch range scoreboard + current scoreboard, deduplicating by id (preferring current)."""
    now = datetime.datetime.now()
    start_date = now - datetime.timedelta(days=days_back)
    end_date = now + datetime.timedelta(days=days_forward)
    dates_str = f"{start_date.strftime('%Y%m%d')}-{end_date.strftime('%Y%m%d')}"

    range_events = []
    current_events = []
    range_ok = False
    current_ok = False

    try:
        url = f"{NFL_BASE}/scoreboard?dates={dates_str}"
        d = session.get(url, timeout=10).json()
        if isinstance(d, dict):
            range_events = d.get('events') or []
            range_ok = True
    except Exception as e:
        print(f"[NFL] Scoreboard range fetch notice ({dates_str}): {e}")

    try:
        fb_d = session.get(f"{NFL_BASE}/scoreboard", timeout=10).json()
        if isinstance(fb_d, dict):
            current_events = fb_d.get('events') or []
            current_ok = True
    except Exception as e:
        print(f"[NFL] Current scoreboard fetch notice: {e}")

    if not range_ok and not current_ok:
        return []

    by_id = {}
    for ev in range_events:
        parsed = _parse_scoreboard_event(ev)
        if parsed and parsed['id']:
            by_id[parsed['id']] = parsed

    # Prefer current /scoreboard event so live/current-week details stay fresh.
    for ev in current_events:
        parsed = _parse_scoreboard_event(ev)
        if parsed and parsed['id']:
            by_id[parsed['id']] = parsed

    return list(by_id.values())


def compute_nfl_games_list():
    """Fetch recent and upcoming NFL games across a 35-day window."""
    games = _fetch_scoreboard_window(14, 21)
    games.sort(key=lambda x: x.get('isoDate') or x.get('date') or '', reverse=True)
    return games


def compute_nfl_matchcenter_games():
    """Fetch and categorize NFL games into live, recent, upcoming, and all games."""
    all_games = _fetch_scoreboard_window(21, 28)
    live_games = [g for g in all_games if g.get('status') == 'LIVE']
    final_games = [g for g in all_games if g.get('status') == 'FINAL']
    upcoming_games = [g for g in all_games if g.get('status') == 'UPCOMING']

    live_games.sort(key=lambda x: x.get('isoDate') or x.get('date') or '')
    final_games.sort(key=lambda x: x.get('isoDate') or x.get('date') or '', reverse=True)
    upcoming_games.sort(key=lambda x: x.get('isoDate') or x.get('date') or '')

    recent_games = live_games + final_games
    deduped_games = live_games + upcoming_games + final_games

    return {
        'recent': recent_games,
        'upcoming': upcoming_games,
        'live': live_games,
        'games': deduped_games,
    }


def compute_nfl_standings():
    """Fetch NFL standings organized by AFC/NFC."""
    d = session.get(f"{NFL_V2_BASE}/standings", timeout=10).json()
    standings = {'AFC': [], 'NFC': []}
    for conf in d.get('children', []):
        c_name = 'AFC' if 'American' in conf.get('name', '') or 'AFC' in conf.get('abbreviation', '') else 'NFC'
        # NFL standings may have divisions nested under conferences
        divisions = conf.get('children', [])
        if divisions:
            for div in divisions:
                div_name = div.get('name', '')
                for tm in div.get('standings', {}).get('entries', []):
                    stats = {s['name']: s.get('displayValue', '0') for s in tm.get('stats', [])}
                    rank = 0
                    for s in tm.get('stats', []):
                        if s.get('type') == 'playoffseed':
                            rank = int(s.get('value', 0))
                            break
                    abbr = tm['team']['abbreviation']
                    standings[c_name].append({
                        'rank': rank,
                        'team': tm['team']['displayName'],
                        'abbr': abbr,
                        'division': div_name,
                        'wins': int(stats.get('wins', 0)),
                        'losses': int(stats.get('losses', 0)),
                        'ties': int(stats.get('ties', 0)),
                        'pct': stats.get('winPercent', '.000'),
                        'pf': stats.get('pointsFor', '0'),
                        'pa': stats.get('pointsAgainst', '0'),
                        'streak': stats.get('streak', '-'),
                    })
        else:
            for tm in conf.get('standings', {}).get('entries', []):
                stats = {s['name']: s.get('displayValue', '0') for s in tm.get('stats', [])}
                rank = 0
                for s in tm.get('stats', []):
                    if s.get('type') == 'playoffseed':
                        rank = int(s.get('value', 0))
                        break
                abbr = tm['team']['abbreviation']
                standings[c_name].append({
                    'rank': rank, 'team': tm['team']['displayName'], 'abbr': abbr,
                    'division': '', 'wins': int(stats.get('wins', 0)),
                    'losses': int(stats.get('losses', 0)), 'ties': int(stats.get('ties', 0)),
                    'pct': stats.get('winPercent', '.000'),
                    'pf': stats.get('pointsFor', '0'), 'pa': stats.get('pointsAgainst', '0'),
                    'streak': stats.get('streak', '-'),
                })
    standings['AFC'].sort(key=lambda x: x['rank'] if x['rank'] > 0 else 999)
    standings['NFC'].sort(key=lambda x: x['rank'] if x['rank'] > 0 else 999)
    return standings


def compute_nfl_players():
    """Fetch NFL player leaders (sorted by passing yards)."""
    url = f'{NFL_WEB_BASE}/statistics/byathlete?region=us&lang=en&contentorigin=espn&isqualified=true&page=1&limit=100&sort=passing.passingYards%3Adesc'
    try:
        d = session.get(url, timeout=10).json()
    except Exception:
        return []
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
                except (ValueError, TypeError):
                    pass
        result_players.append({
            'id': ath['id'],
            'name': ath['displayName'],
            'team': ath.get('teamShortName', 'FA'),
            'pos': ath.get('position', {}).get('abbreviation', 'N/A'),
            'passingYards': round(stats_dict.get('passingYards', 0), 0),
            'rushingYards': round(stats_dict.get('rushingYards', 0), 0),
            'receivingYards': round(stats_dict.get('receivingYards', 0), 0),
            'touchdowns': round(stats_dict.get('passingTouchdowns', 0) + stats_dict.get('rushingTouchdowns', 0) + stats_dict.get('receivingTouchdowns', 0), 0),
            'status': 'Active'
        })
    if not result_players:
        try:
            from backend.adapters.apisports_nfl import FALLBACK_NFL_PLAYERS
            return FALLBACK_NFL_PLAYERS
        except Exception:
            pass
    return result_players


def compute_nfl_stats_leaders():
    """Fetch NFL stat leaders across multiple categories."""
    categories_map = {
        'Passing': ('passing.passingYards', 'passingYards'),
        'Rushing': ('rushing.rushingYards', 'rushingYards'),
        'Receiving': ('receiving.receivingYards', 'receivingYards'),
        'Sacks': ('defensive.sacks', 'sacks'),
        'Interceptions': ('defensive.interceptions', 'interceptions'),
    }
    result = {}
    for cat_label, (sort_key, stat_key) in categories_map.items():
        try:
            url = f'{NFL_WEB_BASE}/statistics/byathlete?region=us&lang=en&contentorigin=espn&isqualified=true&page=1&limit=8&sort={sort_key}%3Adesc'
            d = session.get(url, timeout=10).json()
            global_cats = {c['name']: c['names'] for c in d.get('categories', [])}
            leaders = []
            for idx, p in enumerate(d.get('athletes', [])[:8]):
                ath = p['athlete']
                stats_dict = {}
                for cat_data in p.get('categories', []):
                    cn = cat_data['name']
                    names = global_cats.get(cn, [])
                    values = cat_data.get('values', [])
                    for i in range(min(len(names), len(values))):
                        try:
                            stats_dict[names[i]] = float(values[i])
                        except (ValueError, TypeError):
                            pass
                value = stats_dict.get(stat_key, 0)
                leaders.append({
                    'rank': idx + 1,
                    'name': ath['displayName'],
                    'team': ath.get('teamShortName', 'FA'),
                    'value': round(value, 1)
                })
            result[cat_label] = leaders
        except Exception as e:
            print(f"[NFL] Could not fetch {cat_label} leaders: {e}")
            result[cat_label] = []
    return result


_NFL_TEAM_STAT_ORDER = [
    ('totalYards', 'Total Yards'),
    ('netPassingYards', 'Passing Yards'),
    ('rushingYards', 'Rushing Yards'),
    ('yardsPerPlay', 'Yards / Play'),
    ('firstDowns', 'First Downs'),
    ('completionAttempts', 'Comp / Att'),
    ('thirdDownEff', '3rd Down Eff'),
    ('fourthDownEff', '4th Down Eff'),
    ('redZoneAttempts', 'Red Zone'),
    ('turnovers', 'Turnovers'),
    ('sacksYardsLost', 'Sacks - Yds Lost'),
    ('totalPenaltiesYards', 'Penalties - Yds'),
    ('possessionTime', 'Time of Possession'),
]


def _resolve_box_side(entry, home_id, home_abbr, away_id, away_abbr, fallback_idx=0):
    side = entry.get('homeAway')
    if side in ('home', 'away'):
        return side
    team = entry.get('team') or {}
    tid = str(team.get('id')) if team.get('id') is not None else ''
    abbr = (team.get('abbreviation') or '').upper()
    if tid and home_id and tid == str(home_id):
        return 'home'
    if tid and away_id and tid == str(away_id):
        return 'away'
    if abbr and home_abbr and abbr == home_abbr.upper():
        return 'home'
    if abbr and away_abbr and abbr == away_abbr.upper():
        return 'away'
    return 'away' if fallback_idx == 0 else 'home'


def _parse_team_stats(boxscore, home_id, home_abbr, away_id, away_abbr):
    teams_raw = (boxscore or {}).get('teams') or []
    if not isinstance(teams_raw, list) or not teams_raw:
        return None
    side_stats = {'away': {}, 'home': {}}
    for idx, entry in enumerate(teams_raw):
        if not isinstance(entry, dict):
            continue
        side = _resolve_box_side(entry, home_id, home_abbr, away_id, away_abbr, idx)
        for st in entry.get('statistics') or []:
            if isinstance(st, dict) and st.get('name'):
                side_stats[side][st['name']] = st.get('displayValue', '')

    if not side_stats['away'] and not side_stats['home']:
        return None

    rows = []
    for key, label in _NFL_TEAM_STAT_ORDER:
        away_val = side_stats['away'].get(key, '')
        home_val = side_stats['home'].get(key, '')
        rows.append({
            'key': key,
            'label': label,
            'away': away_val,
            'home': home_val,
            'awayNum': _parse_stat_num(away_val),
            'homeNum': _parse_stat_num(home_val),
        })
    return {
        'away': side_stats['away'],
        'home': side_stats['home'],
        'rows': rows,
    }


def _build_col_index(stat_cat):
    """Map lowercased column keys, names, and labels to their positional index."""
    col_map = {}
    for field in ('keys', 'names', 'labels'):
        cols = stat_cat.get(field) or []
        if isinstance(cols, list):
            for idx, name in enumerate(cols):
                if name is not None:
                    col_map.setdefault(str(name).strip().lower(), idx)
    return col_map


def _col_val(stats_arr, col_map, *candidates, default=''):
    for cand in candidates:
        idx = col_map.get(cand.lower())
        if idx is not None and idx < len(stats_arr):
            val = stats_arr[idx]
            if val is not None:
                return val
    return default


def _parse_player_boxscore(boxscore, home_id, home_abbr, away_id, away_abbr):
    empty_side = lambda: {'passing': [], 'rushing': [], 'receiving': [], 'defensive': []}
    result = {'home': empty_side(), 'away': empty_side()}
    players_raw = (boxscore or {}).get('players') or []
    if not isinstance(players_raw, list):
        return result

    for idx, team_box in enumerate(players_raw):
        if not isinstance(team_box, dict):
            continue
        side = _resolve_box_side(team_box, home_id, home_abbr, away_id, away_abbr, idx)
        for cat in team_box.get('statistics') or []:
            if not isinstance(cat, dict):
                continue
            cat_name = (cat.get('name') or '').strip().lower()
            if cat_name not in ('passing', 'rushing', 'receiving', 'defensive'):
                continue
            col_map = _build_col_index(cat)
            for a_idx, ath_entry in enumerate(cat.get('athletes') or []):
                if not isinstance(ath_entry, dict):
                    continue
                stats_arr = ath_entry.get('stats') or []
                if not isinstance(stats_arr, list) or not stats_arr:
                    continue
                ath = ath_entry.get('athlete') or {}
                pid = str(ath.get('id')) if ath.get('id') is not None else f"{side}-{cat_name}-{a_idx}"
                base = {
                    'id': pid,
                    'name': ath.get('displayName') or ath.get('shortName') or 'Unknown',
                    'pos': (ath.get('position') or {}).get('abbreviation', '') if isinstance(ath.get('position'), dict) else '',
                    'num': str(ath.get('jersey', '')) if ath.get('jersey') is not None else '',
                }
                if cat_name == 'passing':
                    row = {
                        **base,
                        'cmpAtt': str(_col_val(stats_arr, col_map, 'completions/passingAttempts', 'C/ATT', 'cmpAtt', default='0/0')),
                        'yds': _safe_int(_col_val(stats_arr, col_map, 'passingYards', 'YDS', 'yds', default=0)),
                        'td': _safe_int(_col_val(stats_arr, col_map, 'passingTouchdowns', 'TD', 'td', default=0)),
                        'int': _safe_int(_col_val(stats_arr, col_map, 'interceptions', 'INT', 'int', default=0)),
                        'qbr': str(_col_val(stats_arr, col_map, 'adjQBR', 'QBR', 'QBRating', 'RTG', 'qbr', default='0')),
                        'sacks': str(_col_val(stats_arr, col_map, 'sacks-sackYardsLost', 'SACKS', 'sacks', default='0')),
                    }
                elif cat_name == 'rushing':
                    row = {
                        **base,
                        'car': _safe_int(_col_val(stats_arr, col_map, 'rushingAttempts', 'CAR', 'ATT', 'car', default=0)),
                        'yds': _safe_int(_col_val(stats_arr, col_map, 'rushingYards', 'YDS', 'yds', default=0)),
                        'avg': str(_col_val(stats_arr, col_map, 'yardsPerRushAttempt', 'AVG', 'avg', default='0.0')),
                        'td': _safe_int(_col_val(stats_arr, col_map, 'rushingTouchdowns', 'TD', 'td', default=0)),
                        'long': _safe_int(_col_val(stats_arr, col_map, 'longRushing', 'LONG', 'LNG', 'long', default=0)),
                    }
                elif cat_name == 'receiving':
                    row = {
                        **base,
                        'rec': _safe_int(_col_val(stats_arr, col_map, 'receptions', 'REC', 'rec', default=0)),
                        'yds': _safe_int(_col_val(stats_arr, col_map, 'receivingYards', 'YDS', 'yds', default=0)),
                        'avg': str(_col_val(stats_arr, col_map, 'yardsPerReception', 'AVG', 'avg', default='0.0')),
                        'td': _safe_int(_col_val(stats_arr, col_map, 'receivingTouchdowns', 'TD', 'td', default=0)),
                        'long': _safe_int(_col_val(stats_arr, col_map, 'longReception', 'LONG', 'LNG', 'long', default=0)),
                        'tgts': _safe_int(_col_val(stats_arr, col_map, 'receivingTargets', 'TGTS', 'TGT', 'tgts', default=0)),
                    }
                else:  # defensive
                    row = {
                        **base,
                        'tot': _safe_int(_col_val(stats_arr, col_map, 'totalTackles', 'TOT', 'tot', default=0)),
                        'solo': _safe_int(_col_val(stats_arr, col_map, 'soloTackles', 'SOLO', 'solo', default=0)),
                        'sacks': _safe_num(_col_val(stats_arr, col_map, 'sacks', 'SACKS', default=0)),
                        'tfl': _safe_num(_col_val(stats_arr, col_map, 'tacklesForLoss', 'TFL', 'tfl', default=0)),
                        'int': _safe_int(_col_val(stats_arr, col_map, 'interceptions', 'INT', 'int', default=0)),
                    }
                result[side][cat_name].append(row)
    for side in ('home', 'away'):
        for cat_name in ('passing', 'rushing', 'receiving'):
            result[side][cat_name].sort(key=lambda p: (p.get('yds', 0), p.get('td', 0)), reverse=True)
        result[side]['defensive'].sort(key=lambda p: (p.get('tot', 0), p.get('solo', 0)), reverse=True)
    return result


def _compute_top_performers(box_score, home_abbr, away_abbr, home_color, away_color):
    """Derive top 6 yardage performers across passing, rushing, and receiving."""
    candidates = []
    side_meta = {
        'home': (home_abbr, home_color),
        'away': (away_abbr, away_color),
    }
    for side, (team_abbr, team_color) in side_meta.items():
        side_box = box_score.get(side) or {}
        for p in side_box.get('passing') or []:
            candidates.append({
                'id': p['id'], 'name': p['name'], 'team': team_abbr, 'pos': p['pos'],
                'category': 'Passing', 'yards': p['yds'], 'td': p['td'],
                'summary': f"{p['cmpAtt']}, {p['yds']} YDS, {p['td']} TD",
                'color': team_color,
            })
        for p in side_box.get('rushing') or []:
            candidates.append({
                'id': p['id'], 'name': p['name'], 'team': team_abbr, 'pos': p['pos'],
                'category': 'Rushing', 'yards': p['yds'], 'td': p['td'],
                'summary': f"{p['car']} CAR, {p['yds']} YDS, {p['td']} TD",
                'color': team_color,
            })
        for p in side_box.get('receiving') or []:
            candidates.append({
                'id': p['id'], 'name': p['name'], 'team': team_abbr, 'pos': p['pos'],
                'category': 'Receiving', 'yards': p['yds'], 'td': p['td'],
                'summary': f"{p['rec']} REC, {p['yds']} YDS, {p['td']} TD",
                'color': team_color,
            })
    candidates.sort(key=lambda x: (x['yards'], x['td']), reverse=True)
    return candidates[:6]


def _parse_drives(drives_obj):
    if not isinstance(drives_obj, dict):
        return []
    raw_list = list(drives_obj.get('previous') or [])
    current = drives_obj.get('current')
    if isinstance(current, dict) and current:
        curr_id = current.get('id')
        if not curr_id or all(isinstance(d, dict) and d.get('id') != curr_id for d in raw_list):
            raw_list.append(current)

    parsed = []
    for idx, dr in enumerate(raw_list):
        if not isinstance(dr, dict):
            continue
        plays = dr.get('plays')
        play_count = len(plays) if isinstance(plays, list) else _safe_int(dr.get('offensivePlays', plays), 0)
        te = dr.get('timeElapsed')
        time_elapsed = te.get('displayValue', '') if isinstance(te, dict) else (str(te) if te is not None else '')
        parsed.append({
            'id': str(dr.get('id')) if dr.get('id') is not None else str(idx),
            'team': (dr.get('team') or {}).get('abbreviation', ''),
            'description': dr.get('description', ''),
            'yards': _safe_int(dr.get('yards', 0)),
            'plays': play_count,
            'timeElapsed': time_elapsed,
            'result': dr.get('result', dr.get('displayResult', '')),
            'isScore': bool(dr.get('isScore', False)),
        })
    return parsed


def register_routes(app, cache):
    """Register all NFL API routes under /api/nfl/..."""

    @app.route('/api/nfl/games/today')
    def nfl_today_games():
        try:
            data = cache.get_with_swr('nfl:today_games_v2', compute_nfl_today_games, ttl=30, swr_ttl=300)
            return jsonify(data)
        except Exception as e:
            print("ERROR nfl today games:", e)
            return jsonify({'error': 'Failed to fetch NFL games', 'games': []}), 500

    @app.route('/api/nfl/games/matchcenter')
    def nfl_matchcenter():
        try:
            data = cache.get_with_swr('nfl:matchcenter_v2', compute_nfl_matchcenter_games, ttl=30, swr_ttl=300)
            return jsonify(data)
        except Exception as e:
            print("ERROR nfl matchcenter:", e)
            return jsonify({'recent': [], 'upcoming': [], 'live': [], 'games': []})

    @app.route('/api/nfl/games')
    def nfl_games_list():
        try:
            data = cache.get_with_swr('nfl:games_list_v2', compute_nfl_games_list, ttl=300, swr_ttl=3600)
            return jsonify(data)
        except Exception as e:
            print("ERROR nfl games list:", e)
            return jsonify([])

    @app.route('/api/nfl/games/<game_id>')
    def nfl_single_game(game_id):
        cache_key = f'nfl:game_detail_v2_{game_id}'
        cached = cache.get(cache_key)
        if isinstance(cached, dict) and 'boxScore' in cached and 'teamStats' in cached:
            return jsonify(cached)
        try:
            url = f"{NFL_BASE}/summary?event={game_id}"
            d = session.get(url, timeout=10).json()
            header = d.get('header', {})
            comps = (header.get('competitions') or [{}])[0]
            competitors = comps.get('competitors') or []
            home = next((c for c in competitors if c.get('homeAway') == 'home'), competitors[0] if competitors else {})
            away = next((c for c in competitors if c.get('homeAway') == 'away'), competitors[1] if len(competitors) > 1 else {})
            status_type = (comps.get('status') or {}).get('type') or {}
            status = 'UPCOMING'
            if status_type.get('completed'): status = 'FINAL'
            elif status_type.get('state') == 'in': status = 'LIVE'
            home_team = home.get('team') or {}
            away_team = away.get('team') or {}
            home_abbr = home_team.get('abbreviation', '')
            away_abbr = away_team.get('abbreviation', '')
            home_id = home_team.get('id', '')
            away_id = away_team.get('id', '')

            # Extract scoring summary by quarter
            scoring_summary = []
            scoring_plays = d.get('scoringPlays') or []
            for play in scoring_plays:
                scoring_summary.append({
                    'quarter': (play.get('period') or {}).get('number', 0),
                    'time': (play.get('clock') or {}).get('displayValue', ''),
                    'team': (play.get('team') or {}).get('abbreviation', ''),
                    'text': play.get('text', ''),
                    'awayScore': play.get('awayScore', 0),
                    'homeScore': play.get('homeScore', 0),
                })

            # Extract quarter-by-quarter line score
            line_score = []
            for c in competitors:
                team_ls = {'abbr': (c.get('team') or {}).get('abbreviation', ''), 'periods': []}
                for period in c.get('linescores', []):
                    team_ls['periods'].append(_safe_int(period.get('displayValue', period.get('value', 0))))
                line_score.append(team_ls)

            home_ls = next((ls['periods'] for ls in line_score if ls['abbr'] == home_abbr and ls['abbr']), home.get('linescores'))
            away_ls = next((ls['periods'] for ls in line_score if ls['abbr'] == away_abbr and ls['abbr']), away.get('linescores'))
            home_quarters, home_ot = _extract_quarters_and_ot(home_ls)
            away_quarters, away_ot = _extract_quarters_and_ot(away_ls)

            # ESPN only includes this while it has a current drive. Keep the
            # optional fields separate so the UI can hide the tracker when no
            # live field-position data is supplied.
            drives_obj = d.get('drives')
            raw_drive = (drives_obj or {}).get('current') or {}
            current_drive = None
            if raw_drive:
                drive_plays = raw_drive.get('plays', [])
                current_drive = {
                    'team': (raw_drive.get('team') or {}).get('abbreviation', ''),
                    'startYardLine': (raw_drive.get('start') or {}).get('yardLine'),
                    'currentYardLine': (raw_drive.get('end') or {}).get('yardLine'),
                    'playCount': len(drive_plays) if isinstance(drive_plays, list) else None,
                    'yards': raw_drive.get('yards'),
                    'description': raw_drive.get('description', ''),
                }

            home_color = NFL_TEAM_COLORS.get(home_abbr, NFL_TEAM_COLORS.get('WSH', '#013369') if home_abbr == 'WAS' else '#013369')
            away_color = NFL_TEAM_COLORS.get(away_abbr, NFL_TEAM_COLORS.get('WSH', '#D50A0A') if away_abbr == 'WAS' else '#D50A0A')

            boxscore_obj = d.get('boxscore') or {}
            team_stats = _parse_team_stats(boxscore_obj, home_id, home_abbr, away_id, away_abbr)
            player_box = _parse_player_boxscore(boxscore_obj, home_id, home_abbr, away_id, away_abbr)
            top_performers = _compute_top_performers(player_box, home_abbr, away_abbr, home_color, away_color)
            drives_list = _parse_drives(drives_obj)

            comp_date = comps.get('date', '')
            game_data = {
                'id': str(game_id), 'date': comp_date.split('T')[0] if comp_date else '',
                'isoDate': comp_date, 'startTime': comp_date,
                'home': home_team.get('displayName', 'Home'), 'away': away_team.get('displayName', 'Away'),
                'homeAbbr': home_abbr, 'awayAbbr': away_abbr,
                'homeScore': _extract_score(home.get('score')),
                'awayScore': _extract_score(away.get('score')),
                'homeColor': home_color,
                'awayColor': away_color,
                'homeLogo': _optimize_logo_url(_extract_team_logo(home_team, home_abbr)),
                'awayLogo': _optimize_logo_url(_extract_team_logo(away_team, away_abbr)),
                'homeRecord': _extract_record(home),
                'awayRecord': _extract_record(away),
                'homeConference': _get_conference(home_abbr),
                'awayConference': _get_conference(away_abbr),
                'homeQuarters': home_quarters,
                'awayQuarters': away_quarters,
                'homeOvertime': home_ot,
                'awayOvertime': away_ot,
                'broadcast': _extract_broadcast(comps),
                'status': status, 'quarter': status_type.get('detail', ''),
                'time': (comps.get('status') or {}).get('displayClock', '00:00'),
                'arena': (comps.get('venue') or {}).get('fullName', 'NFL Stadium'),
                'scoringSummary': scoring_summary,
                'lineScore': line_score,
                'currentDrive': current_drive,
                'teamStats': team_stats,
                'boxScore': player_box,
                'topPerformers': top_performers,
                'drives': drives_list,
            }
            has_player_box = any(
                bool((player_box.get(side) or {}).get(cat))
                for side in ('home', 'away')
                for cat in ('passing', 'rushing', 'receiving', 'defensive')
            )
            if status in ('FINAL', 'LIVE') and not has_player_box:
                cache_ttl, cache_swr = 30, 120
            elif status == 'LIVE':
                cache_ttl, cache_swr = 15, 86400
            else:
                cache_ttl, cache_swr = 3600, 86400
            cache.set(cache_key, game_data, ttl=cache_ttl, swr_ttl=cache_swr)
            return jsonify(game_data)
        except Exception as e:
            print(f"ERROR nfl_single_game {game_id}:", e)
            return jsonify({'error': 'Game not found'}), 404

    @app.route('/api/nfl/standings')
    def nfl_standings():
        try:
            data = cache.get_with_swr('nfl:standings', compute_nfl_standings, ttl=300, swr_ttl=3600)
            return jsonify(data)
        except Exception as e:
            print("ERROR nfl standings:", e)
            return jsonify({'AFC': [], 'NFC': []})

    @app.route('/api/nfl/players')
    def nfl_players():
        query = request.args.get('search') or request.args.get('q')
        if query:
            try:
                from backend.adapters.apisports_nfl import search_players
                cleaned = query.strip().lower()
                cache_key = f'nfl:players_search_{cleaned}'
                cached = cache.get(cache_key)
                if cached is not None:
                    return jsonify(cached)
                results = search_players(query)
                cache.set(cache_key, results, ttl=1800, swr_ttl=86400)
                return jsonify(results)
            except Exception as e:
                print(f"ERROR searching NFL players: {e}")
        try:
            data = cache.get_with_swr('nfl:players', compute_nfl_players, ttl=1800, swr_ttl=86400)
            return jsonify(data)
        except Exception as e:
            print("ERROR nfl players:", e)
            return jsonify([])

    @app.route('/api/nfl/players/<int:player_id>')
    def nfl_player_detail(player_id):
        cache_key = f'nfl:player_{player_id}'
        cached = cache.get(cache_key)
        if cached is not None:
            return jsonify(cached)
        try:
            from backend.adapters.apisports_nfl import get_player_by_id
            player = get_player_by_id(player_id)
            if player:
                cache.set(cache_key, player, ttl=86400, swr_ttl=604800)
                return jsonify(player)
            return jsonify({'error': 'Player not found'}), 404
        except Exception as e:
            print(f"ERROR nfl player detail {player_id}:", e)
            return jsonify({'error': 'Failed to fetch player details'}), 500

    @app.route('/api/nfl/stats/leaders')
    def nfl_stats_leaders():
        try:
            data = cache.get_with_swr('nfl:stats_leaders', compute_nfl_stats_leaders, ttl=1800, swr_ttl=86400)
            return jsonify(data)
        except Exception as e:
            print("ERROR nfl stats leaders:", e)
            return jsonify({'Passing': [], 'Rushing': [], 'Receiving': [], 'Sacks': [], 'Interceptions': []})

    @app.route('/api/nfl/seasons')
    def nfl_seasons():
        now = datetime.datetime.now()
        curr_y = now.year
        curr_m = now.month

        def get_season_status(start_year):
            end_year = start_year + 1
            if curr_y > end_year or (curr_y == end_year and curr_m > 2):
                return 'Completed'
            if (curr_y == start_year and curr_m >= 9) or (curr_y == end_year and curr_m <= 2):
                return 'In Progress'
            return 'Upcoming'

        seasons = [
            {'year': '2026-27', 'champion': 'TBD', 'mvp': 'TBD', 'status': get_season_status(2026), 'games': 272, 'teams': 32},
            {'year': '2025-26', 'champion': 'Kansas City Chiefs', 'mvp': 'Patrick Mahomes', 'status': get_season_status(2025), 'games': 272, 'teams': 32},
            {'year': '2024-25', 'champion': 'Kansas City Chiefs', 'mvp': 'Lamar Jackson', 'status': 'Completed', 'games': 272, 'teams': 32},
            {'year': '2023-24', 'champion': 'Kansas City Chiefs', 'mvp': 'Lamar Jackson', 'status': 'Completed', 'games': 272, 'teams': 32},
            {'year': '2022-23', 'champion': 'Kansas City Chiefs', 'mvp': 'Patrick Mahomes', 'status': 'Completed', 'games': 272, 'teams': 32},
            {'year': '2021-22', 'champion': 'Los Angeles Rams', 'mvp': 'Aaron Rodgers', 'status': 'Completed', 'games': 272, 'teams': 32},
            {'year': '2020-21', 'champion': 'Tampa Bay Buccaneers', 'mvp': 'Aaron Rodgers', 'status': 'Completed', 'games': 256, 'teams': 32},
            {'year': '2019-20', 'champion': 'Kansas City Chiefs', 'mvp': 'Lamar Jackson', 'status': 'Completed', 'games': 256, 'teams': 32},
            {'year': '2018-19', 'champion': 'New England Patriots', 'mvp': 'Patrick Mahomes', 'status': 'Completed', 'games': 256, 'teams': 32},
            {'year': '2017-18', 'champion': 'Philadelphia Eagles', 'mvp': 'Tom Brady', 'status': 'Completed', 'games': 256, 'teams': 32},
            {'year': '2016-17', 'champion': 'New England Patriots', 'mvp': 'Matt Ryan', 'status': 'Completed', 'games': 256, 'teams': 32},
        ]
        return jsonify(seasons)

    @app.route('/api/nfl/team/<abbr>/info')
    def nfl_team_info(abbr):
        abbr = abbr.upper()
        team_id = NFL_TEAM_IDS.get(abbr)
        if not team_id:
            return jsonify({'error': 'Team not found'}), 404
        cache_key = f'nfl:team_info_{abbr}'
        cached = cache.get(cache_key)
        if cached is not None:
            return jsonify(cached)
        try:
            d = session.get(f"{NFL_V2_BASE}/standings", timeout=10).json()
            team_record = {}
            for conf in d.get('children', []):
                conf_name = 'AFC' if 'American' in conf.get('name', '') or 'AFC' in conf.get('abbreviation', '') else 'NFC'
                divisions = conf.get('children', [])
                entries_list = []
                if divisions:
                    for div in divisions:
                        entries_list.extend(div.get('standings', {}).get('entries', []))
                else:
                    entries_list = conf.get('standings', {}).get('entries', [])
                for tm in entries_list:
                    if tm['team']['abbreviation'] == abbr:
                        stats = {s['name']: s.get('displayValue', '0') for s in tm.get('stats', [])}
                        rank = 0
                        for s in tm.get('stats', []):
                            if s.get('type') == 'playoffseed':
                                rank = int(s.get('value', 0))
                                break
                        team_record = {
                            'conference': conf_name, 'rank': rank,
                            'wins': int(stats.get('wins', 0)), 'losses': int(stats.get('losses', 0)),
                            'ties': int(stats.get('ties', 0)),
                            'pct': stats.get('winPercent', '.000'), 'streak': stats.get('streak', '-'),
                            'pf': stats.get('pointsFor', '0'), 'pa': stats.get('pointsAgainst', '0'),
                        }
                        break
            result = {'abbr': abbr, 'name': NFL_TEAM_FULL_NAMES.get(abbr, abbr), 'color': NFL_TEAM_COLORS.get(abbr, '#013369'), **team_record}
            cache.set(cache_key, result, ttl=300, swr_ttl=3600)
            return jsonify(result)
        except Exception as e:
            print(f'ERROR nfl team info {abbr}:', e)
            return jsonify({'abbr': abbr, 'name': NFL_TEAM_FULL_NAMES.get(abbr, abbr), 'color': NFL_TEAM_COLORS.get(abbr, '#013369')})

    @app.route('/api/nfl/team/<abbr>/schedule')
    def nfl_team_schedule(abbr):
        abbr = abbr.upper()
        team_id = NFL_TEAM_IDS.get(abbr)
        if not team_id:
            return jsonify({'error': 'Team not found'}), 404
        cache_key = f'nfl:team_sched_{abbr}'
        cached = cache.get(cache_key)
        if cached is not None:
            return jsonify(cached)
        try:
            url = f'{NFL_BASE}/teams/{team_id}/schedule'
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
                h_ab = home.get('team', {}).get('abbreviation', '')
                a_ab = away.get('team', {}).get('abbreviation', '')
                result_val = None
                if is_done:
                    is_home = h_ab == abbr
                    if hs == asc: result_val = 'T'
                    elif (hs > asc if is_home else asc > hs): result_val = 'W'
                    else: result_val = 'L'
                ev_date = ev.get('date', '') or comp.get('date', '')
                games.append({
                    'id': ev.get('id'), 'date': ev_date.split('T')[0] if ev_date else '',
                    'isoDate': ev_date, 'startTime': ev_date,
                    'home': home.get('team', {}).get('shortDisplayName', ''),
                    'away': away.get('team', {}).get('shortDisplayName', ''),
                    'homeAbbr': h_ab, 'awayAbbr': a_ab, 'homeScore': hs, 'awayScore': asc,
                    'status': 'FINAL' if is_done else 'UPCOMING',
                    'arena': comp.get('venue', {}).get('fullName', 'NFL Stadium'), 'result': result_val,
                })
            games.sort(key=lambda x: x['date'], reverse=True)
            cache.set(cache_key, games, ttl=120, swr_ttl=1800)
            return jsonify(games)
        except Exception as e:
            print(f'ERROR nfl team schedule {abbr}:', e)
            return jsonify([])

    @app.route('/api/nfl/team/<abbr>/roster')
    def nfl_team_roster(abbr):
        abbr = abbr.upper()
        team_id = NFL_TEAM_IDS.get(abbr)
        if not team_id:
            return jsonify({'error': 'Team not found'}), 404
        cache_key = f'nfl:team_roster_{abbr}'
        cached = cache.get(cache_key)
        if cached is not None:
            return jsonify(cached)
        try:
            url = f'{NFL_BASE}/teams/{team_id}/roster'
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
            print(f'ERROR nfl team roster {abbr}:', e)
            return jsonify([])

    # Prewarm
    def prewarm_nfl():
        tasks = [
            ('nfl:today_games_v2', compute_nfl_today_games, 30, 300),
            ('nfl:matchcenter_v2', compute_nfl_matchcenter_games, 30, 300),
            ('nfl:games_list_v2', compute_nfl_games_list, 300, 3600),
            ('nfl:standings', compute_nfl_standings, 300, 3600),
        ]
        for key, fn, ttl, swr_ttl in tasks:
            try:
                val = fn()
                if val:
                    cache.set(key, val, ttl=ttl, swr_ttl=swr_ttl)
            except Exception as e:
                print(f"[PREWARM-NFL] Notice: could not pre-warm {key}: {e}")

    return prewarm_nfl
