"""
ESPN NFL Adapter
Provides NFL-specific data fetching logic and route registration.
Uses ESPN's football/nfl API endpoints.
"""
import concurrent.futures
import datetime
from flask import jsonify, request
from backend.core.provider_client import ProviderUnavailableError, session
from backend.core.security import SAFE_SLUG_REGEX
from backend.cir_engine.adapter import hydrate_nfl_match_from_summary
from backend.cir_engine.registry import cir_registry
from backend.adapters.espn_nba import _get_fresh_cached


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

NFL_ABBR_ALIASES = {'WAS': 'WSH'}


def _canonical_nfl_abbr(abbr):
    """Map alias NFL abbreviations (e.g. WAS) to canonical team keys (WSH)."""
    clean = (abbr or '').strip().upper()
    return NFL_ABBR_ALIASES.get(clean, clean)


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
    """Safely parse numeric ESPN stat values (int, float, str, dict) into float."""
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


def _extract_nfl_team_season_averages(stat_entries, wins=0, losses=0, ties=0):
    """Extract team PPG, opponent PPG, and point differential from ESPN NFL stat entries."""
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
        games_played = wins + losses + ties

    used_totals = False
    ppg = by_name.get('avgPointsFor')
    if ppg is None and games_played > 0 and by_name.get('pointsFor') is not None:
        ppg = by_name['pointsFor'] / games_played
        used_totals = True

    opp_ppg = by_name.get('avgPointsAgainst')
    if opp_ppg is None and games_played > 0 and by_name.get('pointsAgainst') is not None:
        opp_ppg = by_name['pointsAgainst'] / games_played
        used_totals = True

    diff = by_name.get('avgPointDifferential')
    if diff is None:
        raw_diff = by_name.get('differential')
        if raw_diff is None:
            raw_diff = by_name.get('pointDifferential')
        if raw_diff is not None:
            if (used_totals or (by_name.get('pointDifferential') is not None and by_name.get('differential') is None and by_name.get('avgPointsFor') is None)) and games_played > 0:
                diff = raw_diff / games_played
            else:
                diff = raw_diff
    if diff is None and ppg is not None and opp_ppg is not None:
        diff = ppg - opp_ppg

    return {
        'ppg': round(ppg, 1) if ppg is not None else None,
        'oppPpg': round(opp_ppg, 1) if opp_ppg is not None else None,
        'diff': round(diff, 1) if diff is not None else None,
    }


def _map_game_status(status_type):
    """Normalize an ESPN status.type dict into Airball's canonical status string."""
    status_type = status_type or {}
    status_name = str(status_type.get('name', '') or '').upper()
    state = str(status_type.get('state', '') or '').lower()
    if 'POSTPONED' in status_name:
        return 'POSTPONED'
    if 'DELAYED' in status_name:
        return 'DELAYED'
    if state == 'in' or status_name in ('STATUS_IN_PROGRESS', 'STATUS_HALFTIME'):
        return 'LIVE'
    if status_type.get('completed') or state == 'post' or 'FINAL' in status_name:
        return 'FINAL'
    return 'UPCOMING'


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
    status = _map_game_status(status_type)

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


def _resolve_nfl_date_cache_policy(date_str=None, tz_name=None):
    """Partition NFL date caches by past/today/upcoming in the target timezone."""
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
        cache_key = 'nfl:today_games_v2'
    elif date_str and not tz_name:
        cache_key = f'nfl:games_by_date_{iso_date}'
    else:
        cache_key = f'nfl:games_{iso_date}_{tz_name or "default"}'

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


def compute_nfl_today_games(cache=None, date_str=None, tz_name=None):
    """Fetch NFL scoreboard games for a target date/timezone or current scoreboard."""
    tz = None
    if tz_name:
        try:
            import zoneinfo
            tz = zoneinfo.ZoneInfo(tz_name)
        except Exception as e:
            print(f"Warning: Unknown timezone {tz_name}: {e}")
            tz = None

    if not tz:
        url = f"{NFL_BASE}/scoreboard"
        if date_str:
            clean_date = date_str.replace('-', '')
            url += f"?dates={clean_date}"
            try:
                d = session.get(url, timeout=10).json()
            except Exception as e:
                raise ProviderUnavailableError("NFL scoreboard is temporarily unavailable") from e
        else:
            d = session.get(url, timeout=10).json()
        return [g for g in (_parse_scoreboard_event(ev) for ev in d.get('events', [])) if g is not None]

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
        url = f"{NFL_BASE}/scoreboard?dates={ed}"
        try:
            res = session.get(url, timeout=10).json()
            return res.get('events', []), True
        except Exception as e:
            print(f"Warning: Failed to fetch NFL scoreboard for {ed}: {e}")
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
            ev_id = ev.get('id')
            if ev_id is None or ev_id not in seen_ids:
                if ev_id is not None:
                    seen_ids.add(ev_id)
                all_events.append(ev)

    today_in_tz = datetime.datetime.now(tz).strftime('%Y-%m-%d')
    is_target_today = (target_iso == today_in_tz)

    mapped_games = []
    for ev in all_events:
        try:
            mapped = _parse_scoreboard_event(ev)
        except Exception as e:
            print(f"Warning: Failed to map NFL event {ev.get('id')}: {e}")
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

    if successful_fetches == len(espn_dates):
        return []

    raise ProviderUnavailableError(
        f"NFL scoreboard unavailable for ESPN dates: {', '.join(espn_dates)}"
    )


def _parse_iso_utc(raw_dt):
    """Parse an ISO-8601 timestamp string into a timezone-aware UTC datetime, or None."""
    if not raw_dt or not isinstance(raw_dt, str):
        return None
    try:
        dt = datetime.datetime.fromisoformat(raw_dt.strip().replace('Z', '+00:00'))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=datetime.timezone.utc)
        return dt.astimezone(datetime.timezone.utc)
    except Exception:
        return None


def _extract_calendar_week_targets(fb_d, window_start, window_end):
    """Extract (seasontype, week) targets from ESPN scoreboard calendar overlapping [window_start, window_end]."""
    if not isinstance(fb_d, dict):
        return [], False

    leagues = fb_d.get('leagues')
    first_league = (leagues[0] if isinstance(leagues, list) and leagues else None) or {}
    calendar = first_league.get('calendar') or [] if isinstance(first_league, dict) else []
    if not calendar:
        return [], False

    raw_season_type = (fb_d.get('season') or {}).get('type')
    if isinstance(raw_season_type, dict):
        raw_season_type = raw_season_type.get('type') or raw_season_type.get('id')
    cur_season_type = str(raw_season_type) if raw_season_type not in (None, '') else ''

    raw_week_num = (fb_d.get('week') or {}).get('number')
    cur_week_num = str(raw_week_num) if raw_week_num not in (None, '') else ''

    targets = []
    seen = set()
    for season_entry in calendar:
        if not isinstance(season_entry, dict):
            continue
        st = season_entry.get('value')
        if st in (None, ''):
            continue
        st_str = str(st)
        for week_entry in (season_entry.get('entries') or []):
            if not isinstance(week_entry, dict):
                continue
            wk = week_entry.get('value')
            if wk in (None, ''):
                continue
            wk_str = str(wk)
            if cur_season_type and cur_week_num and st_str == cur_season_type and wk_str == cur_week_num:
                continue
            w_start = _parse_iso_utc(week_entry.get('startDate'))
            w_end = _parse_iso_utc(week_entry.get('endDate'))
            if w_start is None or w_end is None:
                continue
            if w_start <= window_end and w_end >= window_start:
                key = (st_str, wk_str)
                if key not in seen:
                    seen.add(key)
                    targets.append(key)

    return targets, True


def _fetch_scoreboard_window(days_back, days_forward, cache=None):
    """Fetch overlapping calendar weeks + current scoreboard, deduplicating by id (preferring current)."""
    now_utc = datetime.datetime.now(datetime.timezone.utc)
    window_start = now_utc - datetime.timedelta(days=days_back)
    window_end = now_utc + datetime.timedelta(days=days_forward)

    fb_d = None
    current_events = []
    current_ok = False
    try:
        fb_d = session.get(f"{NFL_BASE}/scoreboard", timeout=10).json()
        if isinstance(fb_d, dict):
            current_events = fb_d.get('events') or []
            current_ok = True
    except Exception as e:
        print(f"[NFL] Current scoreboard fetch notice: {e}")

    targets, has_calendar = _extract_calendar_week_targets(fb_d, window_start, window_end)

    range_events = []
    range_ok = False

    if has_calendar:
        if targets:
            def _fetch_week(target):
                st, wk = target
                url = f"{NFL_BASE}/scoreboard?seasontype={st}&week={wk}"
                week_key = f'nfl:scoreboard_week_{st}_{wk}'

                def _load():
                    wd = session.get(url, timeout=10).json()
                    if isinstance(wd, dict):
                        return wd.get('events') or []
                    return None

                try:
                    if cache is not None:
                        evs = cache.get_with_swr(
                            week_key,
                            _load,
                            ttl=60,
                            swr_ttl=600,
                            ttl_resolver=lambda v: (60, 600) if v else (0, 0),
                        )
                        if evs is not None:
                            return evs, True
                        return [], False
                    evs = _load()
                    if evs is not None:
                        return evs, True
                except Exception as e:
                    print(f"[NFL] Scoreboard week fetch notice (seasontype={st}&week={wk}): {e}")
                return [], False

            with concurrent.futures.ThreadPoolExecutor(max_workers=5) as executor:
                for evs, ok in executor.map(_fetch_week, targets):
                    if ok:
                        range_ok = True
                        range_events.extend(evs)
    else:
        start_str = window_start.strftime('%Y%m%d')
        end_str = window_end.strftime('%Y%m%d')
        dates_str = f"{start_str}-{end_str}"
        range_key = f'nfl:scoreboard_week_{start_str}_{end_str}'

        def _load_range():
            url = f"{NFL_BASE}/scoreboard?dates={dates_str}"
            d = session.get(url, timeout=10).json()
            if isinstance(d, dict):
                return d.get('events') or []
            return None

        try:
            if cache is not None:
                evs = cache.get_with_swr(
                    range_key,
                    _load_range,
                    ttl=60,
                    swr_ttl=600,
                    ttl_resolver=lambda v: (60, 600) if v else (0, 0),
                )
            else:
                evs = _load_range()
            if evs is not None:
                range_events = evs
                range_ok = True
        except Exception as e:
            print(f"[NFL] Scoreboard range fetch notice ({dates_str}): {e}")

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


def _nfl_games_list_ttl_resolver(data):
    """Cache non-empty NFL games lists; avoid poisoning cache with empty results."""
    if isinstance(data, list) and len(data) > 0:
        return 300, 3600
    return 0, 0


def _nfl_matchcenter_ttl_resolver(data):
    """Cache non-empty NFL matchcenter payloads; avoid poisoning cache with empty results."""
    if isinstance(data, dict) and (data.get('recent') or data.get('upcoming') or data.get('live')):
        return 30, 300
    return 0, 0


def compute_nfl_games_list(cache=None):
    """Fetch recent and upcoming NFL games across a 35-day window."""
    games = _fetch_scoreboard_window(14, 21, cache=cache)
    games.sort(key=lambda x: x.get('isoDate') or x.get('date') or '', reverse=True)
    return games


def compute_nfl_matchcenter_games(cache=None):
    """Fetch and categorize NFL games into live, recent, upcoming, and all games."""
    all_games = _fetch_scoreboard_window(21, 28, cache=cache)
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


def _get_nfl_standings_raw(cache):
    """Fetch raw ESPN NFL standings with SWR caching."""
    url = f"{NFL_V2_BASE}/standings"
    if cache is None:
        return session.get(url, timeout=10).json()
    return cache.get_with_swr(
        'nfl:standings_raw_v1',
        lambda: session.get(url, timeout=10).json(),
        ttl=300,
        swr_ttl=3600,
    )


def _find_stat_raw(stat_entries, name, default=None):
    for s in stat_entries or []:
        if s.get('name') == name:
            if s.get('displayValue') not in (None, ''):
                return s['displayValue']
            if s.get('value') is not None:
                return s['value']
    return default


def _iter_nfl_standings_groups(raw_payload):
    """Yield (conf_name, div_name, entries) across division-nested or flat NFL standings."""
    for conf in (raw_payload or {}).get('children', []):
        c_name = 'AFC' if 'American' in conf.get('name', '') or 'AFC' in conf.get('abbreviation', '') else 'NFC'
        divisions = conf.get('children', [])
        if divisions:
            for div in divisions:
                yield c_name, div.get('name', ''), div.get('standings', {}).get('entries', [])
        else:
            yield c_name, '', conf.get('standings', {}).get('entries', [])


def _parse_nfl_standings_entry(tm, div_name=''):
    stat_entries = tm.get('stats', [])
    stats = {s.get('name'): s.get('displayValue', '0') for s in stat_entries if s.get('name')}
    rank = 0
    for s in stat_entries:
        if s.get('type') == 'playoffseed':
            rank = _safe_int(s.get('value', 0))
            break
    wins = _safe_int(_find_stat_raw(stat_entries, 'wins', 0))
    losses = _safe_int(_find_stat_raw(stat_entries, 'losses', 0))
    ties = _safe_int(_find_stat_raw(stat_entries, 'ties', 0))
    avgs = _extract_nfl_team_season_averages(stat_entries, wins=wins, losses=losses, ties=ties)
    team_obj = tm.get('team') or {}
    return {
        'rank': rank,
        'team': team_obj.get('displayName', ''),
        'abbr': team_obj.get('abbreviation', ''),
        'division': div_name,
        'wins': wins,
        'losses': losses,
        'ties': ties,
        'pct': stats.get('winPercent', '.000'),
        'pf': str(_find_stat_raw(stat_entries, 'pointsFor', '0')),
        'pa': str(_find_stat_raw(stat_entries, 'pointsAgainst', '0')),
        'streak': stats.get('streak', '-'),
        **avgs,
    }


def compute_nfl_standings(cache=None):
    """Fetch NFL standings organized by AFC/NFC."""
    d = _get_nfl_standings_raw(cache)
    standings = {'AFC': [], 'NFC': []}
    for c_name, div_name, entries in _iter_nfl_standings_groups(d):
        for tm in entries:
            standings[c_name].append(_parse_nfl_standings_entry(tm, div_name))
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
    """Fetch NFL stat leaders across multiple categories concurrently."""
    categories_map = {
        'Passing': ('passing.passingYards', 'passingYards'),
        'Rushing': ('rushing.rushingYards', 'rushingYards'),
        'Receiving': ('receiving.receivingYards', 'receivingYards'),
        'Sacks': ('defensive.sacks', 'sacks'),
        'Interceptions': ('defensive.interceptions', 'interceptions'),
    }

    def _fetch_category(item):
        cat_label, (sort_key, stat_key) = item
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
            return cat_label, leaders
        except Exception as e:
            print(f"[NFL] Could not fetch {cat_label} leaders: {e}")
            return cat_label, []

    result = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as executor:
        for cat_label, leaders in executor.map(_fetch_category, categories_map.items()):
            result[cat_label] = leaders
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


def _get_nfl_summary_status(summary):
    """Return canonical Airball status string from an ESPN NFL summary payload."""
    if not isinstance(summary, dict):
        return 'UPCOMING'
    header = summary.get('header') or {}
    competitions = header.get('competitions') or []
    comp = competitions[0] if competitions else {}
    status_obj = comp.get('status') or header.get('status') or summary.get('status') or {}
    status_type = status_obj.get('type') or {}
    return _map_game_status(status_type)


def _is_nfl_summary_final(summary):
    """Return True when an ESPN NFL summary indicates a completed game."""
    return isinstance(summary, dict) and _get_nfl_summary_status(summary) == 'FINAL'


def _is_nfl_summary_live(summary):
    """Return True when an ESPN NFL summary indicates an in-progress game."""
    return isinstance(summary, dict) and _get_nfl_summary_status(summary) == 'LIVE'


def _resolve_nfl_detail_ttls(status):
    """Return (soft_ttl, hard_ttl) tuned by NFL game status."""
    norm = str(status or '').upper()
    if norm == 'FINAL':
        return 604800, 2592000  # 7d soft / 30d hard
    if norm == 'LIVE':
        return 20, 600
    return 300, 1800


def _nfl_summary_ttl_resolver(summary):
    """Resolve status-aware TTLs for raw ESPN NFL summary payloads."""
    if not isinstance(summary, dict):
        return 0, 0
    return _resolve_nfl_detail_ttls(_get_nfl_summary_status(summary))


def _get_nfl_game_summary(game_id, cache):
    """Fetch and coalesce ESPN NFL game summary responses."""
    url = f"{NFL_BASE}/summary?event={game_id}"
    if cache is None:
        return session.get(url, timeout=10).json()
    return cache.get_with_swr(
        f'nfl:summary_{game_id}',
        lambda: session.get(url, timeout=10).json(),
        ttl=20,
        swr_ttl=600,
        ttl_resolver=_nfl_summary_ttl_resolver,
    )


def _nfl_game_has_player_box(boxscore):
    """Return True when a normalized NFL player boxScore contains at least one row."""
    if not isinstance(boxscore, dict):
        return False
    return any(
        bool((boxscore.get(side) or {}).get(cat))
        for side in ('home', 'away')
        for cat in ('passing', 'rushing', 'receiving', 'defensive')
    )


def _nfl_game_detail_ttl_resolver(game_data):
    """Resolve TTLs for normalized NFL single-game detail payloads."""
    if not isinstance(game_data, dict):
        return 0, 0
    status = game_data.get('status', 'UPCOMING')
    if status in ('FINAL', 'LIVE') and not _nfl_game_has_player_box(game_data.get('boxScore')):
        return 30, 120
    return _resolve_nfl_detail_ttls(status)


def _build_nfl_game_detail(game_id, cache):
    """Fetch coalesced NFL summary and normalize single-game detail with CIR fields."""
    d = _get_nfl_game_summary(game_id, cache)
    if not isinstance(d, dict):
        raise ValueError(f"Invalid NFL game summary for {game_id}")
    header = d.get('header', {})
    comps = (header.get('competitions') or [{}])[0]
    competitors = comps.get('competitors') or []
    home = next((c for c in competitors if c.get('homeAway') == 'home'), competitors[0] if competitors else {})
    away = next((c for c in competitors if c.get('homeAway') == 'away'), competitors[1] if len(competitors) > 1 else {})
    status_type = (comps.get('status') or {}).get('type') or {}
    status = _map_game_status(status_type)
    home_team = home.get('team') or {}
    away_team = away.get('team') or {}
    home_abbr = home_team.get('abbreviation', '')
    away_abbr = away_team.get('abbreviation', '')
    home_id = home_team.get('id', '')
    away_id = away_team.get('id', '')

    scoring_summary = []
    for play in (d.get('scoringPlays') or []):
        scoring_summary.append({
            'quarter': (play.get('period') or {}).get('number', 0),
            'time': (play.get('clock') or {}).get('displayValue', ''),
            'team': (play.get('team') or {}).get('abbreviation', ''),
            'text': play.get('text', ''),
            'awayScore': play.get('awayScore', 0),
            'homeScore': play.get('homeScore', 0),
        })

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

    cir_players = {}
    try:
        cir_snapshot = compute_nfl_cir_snapshot(str(game_id), cache, summary=d)
        if isinstance(cir_snapshot, dict):
            cir_players = cir_snapshot.get('players') or {}
    except Exception as cir_err:
        print(f"[CIR-NFL] Notice: game CIR hydration failed for {game_id}: {cir_err}")

    if cir_players:
        for side in ('home', 'away'):
            side_box = player_box.get(side) or {}
            for cat_name in ('passing', 'rushing', 'receiving', 'defensive'):
                for row in side_box.get(cat_name) or []:
                    p_cir = cir_players.get(row.get('id'))
                    if p_cir:
                        _apply_nfl_cir_fields(row, p_cir)
        for tp in top_performers:
            p_cir = cir_players.get(tp.get('id'))
            if p_cir:
                _apply_nfl_cir_fields(tp, p_cir)

    comp_date = comps.get('date', '')
    return {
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


def _is_manual_nfl_cir_engine(match_id):
    """Return True if match_id is tracked by a manually ingested (non-ESPN NFL) engine."""
    engine = cir_registry.get_engine(str(match_id))
    return engine is not None and getattr(engine, '_cir_source', None) != 'espn_nfl'


def _apply_cir_snapshot_deltas(prev_snapshot, snapshot):
    """Compute poll-to-poll rating delta against a prior snapshot in place."""
    if not isinstance(prev_snapshot, dict) or not isinstance(snapshot, dict):
        return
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


def _apply_nfl_cir_fields(target, p_cir):
    """Attach CIR fields to an NFL box score or top performer row without overwriting passer rating."""
    target['cirRating'] = p_cir['rating']
    target['ratingDelta'] = p_cir.get('delta', 0.0)
    target['zScore'] = p_cir.get('z_score', 0.0)
    target['isProvisional'] = p_cir.get('is_provisional', True)
    target['hasParticipated'] = p_cir.get('has_participated', False)
    target['minutesPlayed'] = p_cir.get('minutes_played', 0.0)
    target['breakdown'] = p_cir.get('breakdown', {'positive': [], 'negative': []})


def compute_nfl_cir_snapshot(game_id, cache, summary=None):
    """Compute or retrieve a CIR RATING_SNAPSHOT for an NFL game."""
    if not isinstance(game_id, str) or not game_id.strip():
        raise ValueError("game_id must be a non-empty string")
    game_id = game_id.strip()

    final_cache_key = f'nfl:cir_final_v1_{game_id}'
    if cache is not None:
        cached_final = cache.get(final_cache_key)
        if cached_final is not None:
            return cached_final

    live_cache_key = f'nfl:cir_live_v1_{game_id}'

    if summary is None:
        if cache is not None:
            fresh_live = _get_fresh_cached(cache, live_cache_key)
            if fresh_live is not None:
                return fresh_live

        if _is_manual_nfl_cir_engine(game_id):
            manual_snapshot = cir_registry.get_snapshot(game_id)
            if manual_snapshot is not None:
                return manual_snapshot

        try:
            summary = _get_nfl_game_summary(game_id, cache)
        except ProviderUnavailableError:
            stale_live = cache.get(live_cache_key) if cache is not None else None
            if stale_live is not None:
                return stale_live
            raise

    if not isinstance(summary, dict):
        raise ValueError(f"Invalid NFL game summary for {game_id}")

    prev_snapshot = cache.get(live_cache_key) if cache is not None else None
    if prev_snapshot is None and not _is_manual_nfl_cir_engine(game_id):
        existing_engine = cir_registry.get_engine(game_id)
        if existing_engine is not None:
            prev_snapshot = existing_engine.get_snapshot()

    snapshot = hydrate_nfl_match_from_summary(game_id, summary, registry=cir_registry)

    engine = cir_registry.get_engine(game_id)
    if engine is not None:
        engine._cir_source = 'espn_nfl'

    _apply_cir_snapshot_deltas(prev_snapshot, snapshot)

    if _is_nfl_summary_final(summary):
        if cache is not None:
            cache.set(final_cache_key, snapshot, ttl=3600, swr_ttl=86400)
            cir_registry.evict_match(game_id)
    elif cache is not None:
        cache.set(live_cache_key, snapshot, ttl=15, swr_ttl=120)

    return snapshot


def register_routes(app, cache):
    """Register all NFL API routes under /api/nfl/..."""

    @app.route('/api/nfl/games/today')
    def nfl_today_games():
        date_param = request.args.get('date')
        tz_param = request.args.get('tz')
        try:
            policy = _resolve_nfl_date_cache_policy(date_str=date_param, tz_name=tz_param)
            data = cache.get_with_swr(
                policy['cache_key'],
                lambda: compute_nfl_today_games(cache, date_str=date_param, tz_name=tz_param),
                ttl=policy['ttl'],
                swr_ttl=policy['swr_ttl'],
                ttl_resolver=policy['ttl_resolver'],
            )
            return jsonify(data)
        except ProviderUnavailableError as e:
            print("ERROR nfl today games: provider unavailable:", e)
            response = jsonify({
                'error': 'NFL scoreboard temporarily unavailable',
                'temporary_unavailable': True,
                'games': [],
            })
            response.headers['Retry-After'] = '30'
            return response, 503
        except Exception as e:
            print("ERROR nfl today games:", e)
            return jsonify({'error': 'Failed to fetch NFL games', 'games': []}), 500

    @app.route('/api/nfl/games/matchcenter')
    def nfl_matchcenter():
        try:
            data = cache.get_with_swr(
                'nfl:matchcenter_v2',
                lambda: compute_nfl_matchcenter_games(cache=cache),
                ttl=30,
                swr_ttl=300,
                ttl_resolver=_nfl_matchcenter_ttl_resolver,
            )
            return jsonify(data)
        except Exception as e:
            print("ERROR nfl matchcenter:", e)
            return jsonify({'recent': [], 'upcoming': [], 'live': [], 'games': []})

    @app.route('/api/nfl/games')
    def nfl_games_list():
        try:
            data = cache.get_with_swr(
                'nfl:games_list_v2',
                lambda: compute_nfl_games_list(cache=cache),
                ttl=300,
                swr_ttl=3600,
                ttl_resolver=_nfl_games_list_ttl_resolver,
            )
            return jsonify(data)
        except Exception as e:
            print("ERROR nfl games list:", e)
            return jsonify([])

    @app.route('/api/nfl/games/<game_id>')
    def nfl_single_game(game_id):
        if not SAFE_SLUG_REGEX.match(game_id or ''):
            return jsonify({'error': 'Invalid game ID'}), 400
        cache_key = f'nfl:game_detail_v2_{game_id}'
        existing = cache.get(cache_key)
        if existing is not None and not (isinstance(existing, dict) and 'boxScore' in existing and 'teamStats' in existing):
            # Evict legacy/incomplete entries so SWR rebuilds the full detail payload.
            with cache.lock:
                cache.store.pop(cache_key, None)
        try:
            game_data = cache.get_with_swr(
                cache_key,
                lambda: _build_nfl_game_detail(game_id, cache),
                ttl=20,
                swr_ttl=600,
                ttl_resolver=_nfl_game_detail_ttl_resolver,
            )
            resp = jsonify(game_data)
            if (
                isinstance(game_data, dict)
                and game_data.get('status') == 'FINAL'
                and _nfl_game_has_player_box(game_data.get('boxScore'))
            ):
                resp.headers['X-Airball-Cache-Profile'] = 'final'
            return resp
        except Exception as e:
            print(f"ERROR nfl_single_game {game_id}:", e)
            return jsonify({'error': 'Game not found'}), 404

    @app.route('/api/nfl/games/<game_id>/ratings')
    def nfl_ratings(game_id):
        if not SAFE_SLUG_REGEX.match(game_id or ''):
            return jsonify({'error': 'Invalid game ID'}), 400
        try:
            snapshot = compute_nfl_cir_snapshot(game_id, cache)
            if snapshot is None:
                return jsonify({'error': 'Ratings snapshot not found', 'game_id': game_id}), 404
            resp = jsonify(snapshot)
            if cache.get(f'nfl:cir_final_v1_{game_id}') is not None:
                resp.headers['X-Airball-Cache-Profile'] = 'final'
            return resp, 200
        except ProviderUnavailableError:
            return jsonify({'error': 'NFL ratings temporarily unavailable', 'game_id': game_id}), 503
        except ValueError:
            return jsonify({'error': 'Ratings snapshot not found', 'game_id': game_id}), 404
        except Exception as e:
            print(f"ERROR nfl ratings {game_id}:", e)
            return jsonify({'error': 'Ratings snapshot not found', 'game_id': game_id}), 404

    @app.route('/api/nfl/standings')
    def nfl_standings():
        try:
            data = cache.get_with_swr('nfl:standings', lambda: compute_nfl_standings(cache), ttl=300, swr_ttl=3600)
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
        canon_abbr = _canonical_nfl_abbr(abbr)
        team_id = NFL_TEAM_IDS.get(canon_abbr)
        if not team_id:
            return jsonify({'error': 'Team not found'}), 404
        cache_key = f'nfl:team_info_v2_{canon_abbr}'

        def _compute_team_info():
            team_record = {}
            try:
                d = _get_nfl_standings_raw(cache)
            except Exception as standings_err:
                print(f'WARN nfl standings_raw for {canon_abbr}:', standings_err)
                d = None

            for conf_name, div_name, entries in _iter_nfl_standings_groups(d):
                for tm in entries:
                    tm_abbr = (tm.get('team') or {}).get('abbreviation', '')
                    if _canonical_nfl_abbr(tm_abbr) == canon_abbr:
                        parsed = _parse_nfl_standings_entry(tm, div_name)
                        parsed.pop('team', None)
                        parsed.pop('abbr', None)
                        team_record = {'conference': conf_name, **parsed}
                        break
                if team_record:
                    break

            if not team_record:
                cached_standings = cache.get('nfl:standings')
                if isinstance(cached_standings, dict):
                    for conf_name in ('AFC', 'NFC'):
                        for entry in cached_standings.get(conf_name, []) or []:
                            if _canonical_nfl_abbr(entry.get('abbr', '')) == canon_abbr:
                                team_record = {
                                    'conference': conf_name,
                                    'division': entry.get('division', ''),
                                    'rank': entry.get('rank', 0),
                                    'wins': entry.get('wins', 0),
                                    'losses': entry.get('losses', 0),
                                    'ties': entry.get('ties', 0),
                                    'pct': entry.get('pct', '.000'),
                                    'streak': entry.get('streak', '-'),
                                    'pf': entry.get('pf', '0'),
                                    'pa': entry.get('pa', '0'),
                                    'ppg': entry.get('ppg'),
                                    'oppPpg': entry.get('oppPpg'),
                                    'diff': entry.get('diff'),
                                }
                                break
                        if team_record:
                            break

            if 'wins' not in team_record or team_record.get('ppg') is None or team_record.get('oppPpg') is None:
                try:
                    team_url = f'{NFL_BASE}/teams/{team_id}'
                    team_payload = session.get(team_url, timeout=8).json()
                    record_items = ((team_payload.get('team') or {}).get('record') or {}).get('items') or []
                    if record_items:
                        rec_stats = record_items[0].get('stats', []) or []
                        if 'wins' not in team_record:
                            rec_map = {s.get('name'): s for s in rec_stats if s.get('name')}
                            if 'wins' in rec_map or 'losses' in rec_map:
                                w = _safe_int(rec_map.get('wins', {}).get('value', rec_map.get('wins', {}).get('displayValue')), 0)
                                l = _safe_int(rec_map.get('losses', {}).get('value', rec_map.get('losses', {}).get('displayValue')), 0)
                                t = _safe_int(rec_map.get('ties', {}).get('value', rec_map.get('ties', {}).get('displayValue')), 0)
                                pct_entry = rec_map.get('winPercent', {})
                                pct_val = pct_entry.get('displayValue')
                                if not pct_val:
                                    pct_num = _safe_float(pct_entry.get('value'))
                                    total_g = w + l + t
                                    if pct_num is None and total_g > 0:
                                        pct_num = (w + 0.5 * t) / total_g
                                    pct_val = f'{pct_num:.3f}'.lstrip('0') if pct_num is not None else '.000'
                                team_record['conference'] = team_record.get('conference') or _get_conference(canon_abbr)
                                team_record['division'] = team_record.get('division', '')
                                team_record['rank'] = team_record.get('rank', 0)
                                team_record['wins'] = w
                                team_record['losses'] = l
                                team_record['ties'] = t
                                team_record['pct'] = pct_val
                                team_record['streak'] = team_record.get('streak', '-')
                                pf_entry = rec_map.get('pointsFor', {})
                                pa_entry = rec_map.get('pointsAgainst', {})
                                team_record['pf'] = str(pf_entry.get('displayValue', pf_entry.get('value', '0')))
                                team_record['pa'] = str(pa_entry.get('displayValue', pa_entry.get('value', '0')))
                        fallback_avgs = _extract_nfl_team_season_averages(
                            rec_stats,
                            wins=team_record.get('wins', 0),
                            losses=team_record.get('losses', 0),
                            ties=team_record.get('ties', 0),
                        )
                        for key in ('ppg', 'oppPpg', 'diff'):
                            if team_record.get(key) is None and fallback_avgs.get(key) is not None:
                                team_record[key] = fallback_avgs[key]
                except Exception:
                    pass

            if 'wins' not in team_record:
                return None

            return {
                'abbr': canon_abbr,
                'name': NFL_TEAM_FULL_NAMES.get(canon_abbr, canon_abbr),
                'color': NFL_TEAM_COLORS.get(canon_abbr, '#013369'),
                **team_record,
            }

        try:
            result = cache.get_with_swr(cache_key, _compute_team_info, ttl=300, swr_ttl=3600)
            if result is None:
                return jsonify({'error': 'Team info temporarily unavailable'}), 503
            return jsonify(result)
        except Exception as e:
            print(f'ERROR nfl team info {canon_abbr}:', e)
            return jsonify({'error': 'Team info temporarily unavailable'}), 503

    @app.route('/api/nfl/team/<abbr>/schedule')
    def nfl_team_schedule(abbr):
        canon_abbr = _canonical_nfl_abbr(abbr)
        team_id = NFL_TEAM_IDS.get(canon_abbr)
        if not team_id:
            return jsonify({'error': 'Team not found'}), 404
        cache_key = f'nfl:team_sched_{canon_abbr}'

        def _compute_team_schedule():
            url = f'{NFL_BASE}/teams/{team_id}/schedule'
            d = session.get(url, timeout=15).json()
            games = []
            for ev in d.get('events', []):
                comp = (ev.get('competitions') or [{}])[0]
                competitors = comp.get('competitors') or []
                if len(competitors) < 2:
                    continue
                home = next((c for c in competitors if c.get('homeAway') == 'home'), competitors[0])
                away = next((c for c in competitors if c.get('homeAway') == 'away'), competitors[1])
                status_type = (comp.get('status') or {}).get('type') or (ev.get('status') or {}).get('type') or {}
                status = _map_game_status(status_type)
                is_done = bool(status_type.get('completed', False)) or status == 'FINAL'
                hs, asc = 0, 0
                if is_done or status == 'LIVE':
                    hs = _extract_score(home.get('score'))
                    asc = _extract_score(away.get('score'))
                h_ab = (home.get('team') or {}).get('abbreviation', '')
                a_ab = (away.get('team') or {}).get('abbreviation', '')
                result_val = None
                if is_done:
                    is_home = _canonical_nfl_abbr(h_ab) == canon_abbr
                    if hs == asc:
                        result_val = 'T'
                    elif (hs > asc if is_home else asc > hs):
                        result_val = 'W'
                    else:
                        result_val = 'L'
                ev_date = ev.get('date', '') or comp.get('date', '')
                games.append({
                    'id': ev.get('id'), 'date': ev_date.split('T')[0] if ev_date else '',
                    'isoDate': ev_date, 'startTime': ev_date,
                    'home': (home.get('team') or {}).get('shortDisplayName', ''),
                    'away': (away.get('team') or {}).get('shortDisplayName', ''),
                    'homeAbbr': h_ab, 'awayAbbr': a_ab, 'homeScore': hs, 'awayScore': asc,
                    'status': status,
                    'arena': (comp.get('venue') or {}).get('fullName', 'NFL Stadium'), 'result': result_val,
                })
            games.sort(key=lambda x: x['isoDate'] or x['date'], reverse=True)
            return games

        try:
            games = cache.get_with_swr(cache_key, _compute_team_schedule, ttl=120, swr_ttl=1800)
            return jsonify(games)
        except Exception as e:
            print(f'ERROR nfl team schedule {canon_abbr}:', e)
            return jsonify({'error': 'Team schedule temporarily unavailable'}), 503

    @app.route('/api/nfl/team/<abbr>/roster')
    def nfl_team_roster(abbr):
        canon_abbr = _canonical_nfl_abbr(abbr)
        team_id = NFL_TEAM_IDS.get(canon_abbr)
        if not team_id:
            return jsonify({'error': 'Team not found'}), 404
        cache_key = f'nfl:team_roster_v2_{canon_abbr}'

        def _compute_team_roster():
            def _extract_athletes(raw_list):
                flat = []
                for item in (raw_list or []):
                    if isinstance(item, dict) and isinstance(item.get('items'), list):
                        flat.extend(a for a in item['items'] if isinstance(a, dict))
                    elif isinstance(item, dict):
                        flat.append(item)
                return flat

            last_err = None
            athletes = []
            try:
                url = f'{NFL_BASE}/teams/{team_id}/roster'
                d = session.get(url, timeout=15).json()
                athletes = _extract_athletes((d or {}).get('athletes'))
            except Exception as err:
                last_err = err

            if not athletes:
                try:
                    fallback_url = f'{NFL_BASE}/teams/{team_id}?enable=roster,stats'
                    payload = session.get(fallback_url, timeout=15).json()
                    athletes = _extract_athletes(((payload or {}).get('team') or {}).get('athletes'))
                except Exception as err2:
                    last_err = err2

            if not athletes and last_err is not None:
                raise ProviderUnavailableError('Team roster temporarily unavailable')

            players = []
            for ath in athletes:
                pos = ath.get('position') or {}
                pos_abbr = pos.get('abbreviation', 'N/A') if isinstance(pos, dict) else 'N/A'
                exp = ath.get('experience') or {}
                exp_years = exp.get('years', 0) if isinstance(exp, dict) else 0
                college_obj = ath.get('college') or {}
                college_name = (
                    college_obj.get('name') or college_obj.get('shortName') or ''
                    if isinstance(college_obj, dict) else (str(college_obj) if college_obj else '')
                )
                status_obj = ath.get('status') or {}
                status_name = status_obj.get('name', 'Active') if isinstance(status_obj, dict) else 'Active'
                players.append({
                    'id': ath.get('id'), 'name': ath.get('displayName', ''),
                    'number': ath.get('jersey', ''), 'pos': pos_abbr,
                    'height': ath.get('displayHeight', ''), 'weight': ath.get('displayWeight', ''),
                    'age': ath.get('age', ''), 'experience': exp_years,
                    'college': college_name,
                    'status': status_name or 'Active',
                })
            # Return None when empty so SWR never poisons the cache with []
            return players or None

        try:
            players = cache.get_with_swr(cache_key, _compute_team_roster, ttl=600, swr_ttl=86400)
            return jsonify(players if players is not None else [])
        except Exception as e:
            print(f'ERROR nfl team roster {canon_abbr}:', e)
            return jsonify({'error': 'Team roster temporarily unavailable'}), 503

    # Prewarm
    def prewarm_nfl():
        today_games = None
        mc_data = None
        tasks = [
            ('nfl:today_games_v2', lambda: compute_nfl_today_games(cache), 30, 300, None),
            ('nfl:matchcenter_v2', lambda: compute_nfl_matchcenter_games(cache=cache), 30, 300, _nfl_matchcenter_ttl_resolver),
            ('nfl:games_list_v2', lambda: compute_nfl_games_list(cache=cache), 300, 3600, _nfl_games_list_ttl_resolver),
            ('nfl:standings', lambda: compute_nfl_standings(cache), 300, 3600, None),
        ]
        for key, fn, ttl, swr_ttl, resolver in tasks:
            try:
                val = fn()
                if val:
                    resolved_ttl, resolved_swr = resolver(val) if resolver else (ttl, swr_ttl)
                    if resolved_ttl > 0 or resolved_swr > 0:
                        cache.set(key, val, ttl=resolved_ttl, swr_ttl=resolved_swr)
                    if key == 'nfl:today_games_v2':
                        today_games = val
                    elif key == 'nfl:matchcenter_v2':
                        mc_data = val
            except Exception as e:
                print(f"[PREWARM-NFL] Notice: could not pre-warm {key}: {e}")

        candidate_games = []
        seen_gids = set()
        for source in (
            today_games if isinstance(today_games, list) else [],
            (mc_data.get('live') or []) if isinstance(mc_data, dict) else [],
            (mc_data.get('recent') or []) if isinstance(mc_data, dict) else [],
        ):
            for g in source:
                if not isinstance(g, dict):
                    continue
                gid = str(g.get('id', ''))
                status = str(g.get('status', '')).upper()
                if status in ('LIVE', 'FINAL') and SAFE_SLUG_REGEX.match(gid) and gid not in seen_gids:
                    seen_gids.add(gid)
                    candidate_games.append(gid)
                    if len(candidate_games) >= 3:
                        break
            if len(candidate_games) >= 3:
                break

        for gid in candidate_games:
            try:
                detail = _build_nfl_game_detail(gid, cache)
                ttl, swr_ttl = _nfl_game_detail_ttl_resolver(detail)
                if ttl > 0 or swr_ttl > 0:
                    cache.set(f'nfl:game_detail_v2_{gid}', detail, ttl=ttl, swr_ttl=swr_ttl)
            except Exception as e:
                print(f"[PREWARM-NFL] Notice: could not pre-warm details for {gid}: {e}")

    return prewarm_nfl
