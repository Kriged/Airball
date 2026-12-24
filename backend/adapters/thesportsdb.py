"""
TheSportsDB Adapter
Provides team logos and fighter photos from TheSportsDB free-tier API (key "3").
All data is aggressively cached (24h TTL) since logos/images rarely change.

Endpoints exposed:
  GET /api/nba/teams/logos  → {'LAL': 'https://...', ...}
  GET /api/nfl/teams/logos  → {'KC': 'https://...', ...}
  GET /api/ufc/fighter/<name>/photo → {'photoUrl': 'https://...'}
"""
import os
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
import requests
from flask import jsonify
from backend.core.provider_client import (
    ProviderRateLimitedError,
    ProviderUnavailableError,
    fetch_with_circuit_breaker,
)
from backend.core.security import sanitize_string

PHOTO_HIT_TTL = 86400        # 24h soft for confirmed photo hits
PHOTO_MISS_TTL = 21600       # 6h soft for confirmed photo misses
PHOTO_CONFIRMED_SWR = 604800 # 7d hard for confirmed hits/misses

def get_tsdb_base():
    """Retrieve TheSportsDB base URL using configured environment key."""
    key = (os.getenv("THESPORTSDB_KEY") or "3").strip()
    return f"https://www.thesportsdb.com/api/v1/json/{key}"

# Persistent session shared for TheSportsDB calls
_session = requests.Session()

# ---------------------------------------------------------------------------
# NBA team name mapping: app abbreviation -> full name for TSDB search
# ---------------------------------------------------------------------------
NBA_TEAMS = {
    'ATL': 'Atlanta Hawks',
    'BOS': 'Boston Celtics',
    'BKN': 'Brooklyn Nets',
    'CHA': 'Charlotte Hornets',
    'CHI': 'Chicago Bulls',
    'CLE': 'Cleveland Cavaliers',
    'DAL': 'Dallas Mavericks',
    'DEN': 'Denver Nuggets',
    'DET': 'Detroit Pistons',
    'GSW': 'Golden State Warriors',
    'HOU': 'Houston Rockets',
    'IND': 'Indiana Pacers',
    'LAC': 'LA Clippers',
    'LAL': 'Los Angeles Lakers',
    'MEM': 'Memphis Grizzlies',
    'MIA': 'Miami Heat',
    'MIL': 'Milwaukee Bucks',
    'MIN': 'Minnesota Timberwolves',
    'NOP': 'New Orleans Pelicans',
    'NYK': 'New York Knicks',
    'OKC': 'Oklahoma City Thunder',
    'ORL': 'Orlando Magic',
    'PHI': 'Philadelphia 76ers',
    'PHX': 'Phoenix Suns',
    'POR': 'Portland Trail Blazers',
    'SAC': 'Sacramento Kings',
    'SAS': 'San Antonio Spurs',
    'TOR': 'Toronto Raptors',
    'UTA': 'Utah Jazz',
    'WAS': 'Washington Wizards',
}

# ---------------------------------------------------------------------------
# NFL team name mapping
# ---------------------------------------------------------------------------
NFL_TEAMS = {
    'ARI': 'Arizona Cardinals',
    'ATL': 'Atlanta Falcons',
    'BAL': 'Baltimore Ravens',
    'BUF': 'Buffalo Bills',
    'CAR': 'Carolina Panthers',
    'CHI': 'Chicago Bears',
    'CIN': 'Cincinnati Bengals',
    'CLE': 'Cleveland Browns',
    'DAL': 'Dallas Cowboys',
    'DEN': 'Denver Broncos',
    'DET': 'Detroit Lions',
    'GB':  'Green Bay Packers',
    'HOU': 'Houston Texans',
    'IND': 'Indianapolis Colts',
    'JAX': 'Jacksonville Jaguars',
    'KC':  'Kansas City Chiefs',
    'LV':  'Las Vegas Raiders',
    'LAC': 'Los Angeles Chargers',
    'LAR': 'Los Angeles Rams',
    'MIA': 'Miami Dolphins',
    'MIN': 'Minnesota Vikings',
    'NE':  'New England Patriots',
    'NO':  'New Orleans Saints',
    'NYG': 'New York Giants',
    'NYJ': 'New York Jets',
    'PHI': 'Philadelphia Eagles',
    'PIT': 'Pittsburgh Steelers',
    'SF':  'San Francisco 49ers',
    'SEA': 'Seattle Seahawks',
    'TB':  'Tampa Bay Buccaneers',
    'TEN': 'Tennessee Titans',
    'WSH': 'Washington Commanders',
}


# ---------------------------------------------------------------------------
# Instant sized ESPN edge CDN logo maps (eliminates 62 slow TSDB HTTP calls)
# ---------------------------------------------------------------------------
_NBA_ESPN_OVERRIDES = {
    'NYK': 'ny',
    'WAS': 'wsh',
    'SAS': 'sa',
    'GSW': 'gs',
    'UTA': 'utah',
    'NOP': 'no',
}

NBA_FAST_LOGOS = {
    abbr: (
        f"https://a.espncdn.com/combiner/i?img=/i/teamlogos/nba/500/scoreboard/"
        f"{_NBA_ESPN_OVERRIDES.get(abbr, abbr.lower())}.png&w=96&h=96"
    )
    for abbr in NBA_TEAMS
}

_NFL_ESPN_OVERRIDES = {
    'WAS': 'wsh',
}

NFL_FAST_LOGOS = {
    abbr: (
        f"https://a.espncdn.com/combiner/i?img=/i/teamlogos/nfl/500/scoreboard/"
        f"{_NFL_ESPN_OVERRIDES.get(abbr, abbr.lower())}.png&w=96&h=96"
    )
    for abbr in [*NFL_TEAMS.keys(), 'WAS']
}


# ---------------------------------------------------------------------------
# Core fetch helpers
# ---------------------------------------------------------------------------

def _fetch_team_logo(team_name):
    """Look up a team by name on TheSportsDB and return its badge URL or None."""
    try:
        url = f"{get_tsdb_base()}/searchteams.php"
        resp = _session.get(url, params={'t': team_name}, timeout=10)
        resp.raise_for_status()
        teams = resp.json().get('teams') or []
        if teams:
            return teams[0].get('strTeamBadge') or teams[0].get('strTeamLogo')
    except Exception as e:
        print(f"[TSDB] fetch_team_logo error for '{team_name}': {e}")
    return None


def _lookup_player_photo(player_name, cache=None):
    """Look up a player/fighter photo via circuit breaker.

    Returns (photo_url_or_none, is_transient_error). Transient errors (timeouts,
    5xx, 429, circuit open, or request/JSON failures) must not be cached for 7d.
    """
    cooldown_key = 'tsdb_player_photo'
    if cache is not None and time.time() < cache.cooldown_until(cooldown_key):
        return None, True
    try:
        url = f"{get_tsdb_base()}/searchplayers.php"
        resp = fetch_with_circuit_breaker(
            "thesportsdb",
            url,
            request_session=_session,
            params={'p': player_name},
            timeout=(2.0, 3.0),
        )
        players = resp.json().get('player') or []
        if players:
            return (players[0].get('strThumb') or players[0].get('strCutout')), False
        return None, False
    except ProviderRateLimitedError as e:
        if cache is not None:
            cache.set_cooldown(cooldown_key, time.time() + 600, persist=False)
        print(f"[TSDB] fetch_player_photo rate-limited for '{player_name}': {e}")
        return None, True
    except ProviderUnavailableError as e:
        print(f"[TSDB] fetch_player_photo unavailable for '{player_name}': {e}")
        return None, True
    except Exception as e:
        msg = str(e)
        if cache is not None and ('403' in msg or '429' in msg):
            cache.set_cooldown(cooldown_key, time.time() + 600, persist=False)
        print(f"[TSDB] fetch_player_photo error for '{player_name}': {e}")
        return None, True


def _fetch_player_photo(player_name, cache=None):
    """Look up a player/fighter by name and return their thumb URL or None."""
    photo_url, _is_transient_error = _lookup_player_photo(player_name, cache=cache)
    return photo_url


def _compute_logos(team_map):
    """
    Fetch logos concurrently using ThreadPoolExecutor with controlled concurrency.
    Returns abbr -> logo_url dict.
    """
    result = {}

    def fetch_item(abbr, name):
        return abbr, _fetch_team_logo(name)

    with ThreadPoolExecutor(max_workers=5) as executor:
        futures = {executor.submit(fetch_item, abbr, name): abbr for abbr, name in team_map.items()}
        for future in as_completed(futures):
            abbr = futures[future]
            try:
                abbr_res, logo = future.result()
                if logo:
                    result[abbr_res] = logo
            except Exception as e:
                print(f"[TSDB] Logo fetch failed for {abbr}: {e}")
    return result


# ---------------------------------------------------------------------------
# Route registration
# ---------------------------------------------------------------------------

def register_routes(app, cache):
    """Register TheSportsDB logo/photo routes and return a prewarm function."""

    def _get_or_populate_fast_logos(cache_key, fast_logos):
        """Return cached non-empty logos or populate immediately from fast CDN map."""
        cached = cache.get(cache_key)
        if cached:
            return cached
        logos = dict(fast_logos)
        if logos:
            cache.set(cache_key, logos, ttl=86400, swr_ttl=604800)
        return logos

    @app.route('/api/nba/teams/logos')
    def nba_team_logos():
        """Return a map of NBA team abbreviation -> logo URL (cached 24h)."""
        try:
            return jsonify(_get_or_populate_fast_logos('nba:logos_v2', NBA_FAST_LOGOS))
        except Exception as e:
            print("ERROR nba team logos:", e)
            return jsonify({}), 500

    @app.route('/api/nfl/teams/logos')
    def nfl_team_logos():
        """Return a map of NFL team abbreviation -> logo URL (cached 24h)."""
        try:
            return jsonify(_get_or_populate_fast_logos('nfl:logos_v2', NFL_FAST_LOGOS))
        except Exception as e:
            print("ERROR nfl team logos:", e)
            return jsonify({}), 500

    @app.route('/api/ufc/fighter/<path:name>/photo')
    def ufc_fighter_photo(name):
        """Return the headshot URL for a UFC fighter (cached 24h)."""
        clean_name = sanitize_string(name, max_len=100)
        if not clean_name:
            return jsonify({'photoUrl': ''}), 400

        cache_key = f'ufc:photo_{clean_name.lower()}'
        try:
            def _compute():
                photo_url, is_transient_error = _lookup_player_photo(clean_name, cache=cache)
                if is_transient_error:
                    # Do not poison cache on timeouts, 5xx, 429, or circuit-open failures.
                    return None
                return {'photoUrl': photo_url or ''}

            def _ttl_resolver(val):
                if isinstance(val, dict) and val.get('photoUrl'):
                    return PHOTO_HIT_TTL, PHOTO_CONFIRMED_SWR
                return PHOTO_MISS_TTL, PHOTO_CONFIRMED_SWR

            result = cache.get_with_swr(
                cache_key,
                _compute,
                ttl=PHOTO_MISS_TTL,
                swr_ttl=PHOTO_CONFIRMED_SWR,
                ttl_resolver=_ttl_resolver,
            )
            return jsonify(result if result is not None else {'photoUrl': ''})
        except Exception as e:
            print(f"ERROR ufc fighter photo for '{clean_name}':", e)
            return jsonify({'photoUrl': ''}), 500

    # ------------------------------------------------------------------
    # Prewarm: populate instant team logo maps into v2 cache keys
    # ------------------------------------------------------------------
    def prewarm_tsdb():
        for cache_key, fast_logos, label in [
            ('nba:logos_v2', NBA_FAST_LOGOS, 'NBA'),
            ('nfl:logos_v2', NFL_FAST_LOGOS, 'NFL'),
        ]:
            # Skip if already warm with non-empty data
            if cache.get(cache_key):
                continue
            try:
                logos = dict(fast_logos)
                if logos:
                    cache.set(cache_key, logos, ttl=86400, swr_ttl=604800)
                    print(f"[PREWARM-TSDB] Loaded {len(logos)} {label} logos")
            except Exception as e:
                print(f"[PREWARM-TSDB] Could not pre-warm {cache_key}: {e}")

    return prewarm_tsdb
