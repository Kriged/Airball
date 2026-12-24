"""
Test Football API endpoints and CIR v1.0 integration.
"""
import datetime
import pytest

from backend.app import app

DOMESTIC_LEAGUES = ['epl', 'laliga', 'seriea', 'bundesliga', 'ligue1']
EUROPE_LEAGUES = ['ucl', 'uel', 'uecl']
ALL_COMPETITIONS = DOMESTIC_LEAGUES + EUROPE_LEAGUES
INVALID_SLUG = 'bad$slug!'
UNKNOWN_SLUG = 'nonexistent-league-xyz'


@pytest.fixture
def client():
    app.config['TESTING'] = True
    with app.test_client() as test_client:
        yield test_client


@pytest.fixture
def live_game_id(client):
    res = client.get('/api/football/games?league=epl&status=LIVE')
    assert res.status_code == 200
    games = res.get_json()
    assert isinstance(games, list) and len(games) > 0, 'Expected at least one LIVE EPL game'
    return games[0]['id']


def test_health_includes_football(client):
    res = client.get('/api/health')
    assert res.status_code == 200
    data = res.get_json()
    assert data['status'] == 'ok'
    assert 'football' in data['sports']


def test_football_leagues(client):
    res = client.get('/api/football/leagues')
    assert res.status_code == 200
    data = res.get_json()
    assert 'domestic' in data and 'europe' in data
    domestic_slugs = [l['slug'] for l in data['domestic']]
    europe_slugs = [l['slug'] for l in data['europe']]
    assert domestic_slugs == DOMESTIC_LEAGUES
    assert europe_slugs == EUROPE_LEAGUES


def test_football_home_defaults_to_epl(client):
    res = client.get('/api/football/home')
    assert res.status_code == 200
    data = res.get_json()
    assert data['league']['slug'] == 'epl'
    for key in ('current', 'upcoming', 'recent', 'miniStandings', 'topPerformers'):
        assert key in data, f'Missing key {key} in /api/football/home'
        assert isinstance(data[key], list)

    assert len(data['current']) > 0
    assert len(data['upcoming']) > 0
    assert len(data['recent']) > 0
    assert len(data['miniStandings']) == 6
    assert len(data['topPerformers']) > 0

    for perf in data['topPerformers']:
        rating = perf.get('rating') if 'rating' in perf else perf.get('seasonRating')
        assert rating is not None, f'Performer missing rating: {perf}'
        assert 1.0 <= float(rating) <= 10.0, f'Rating out of [1.0, 10.0]: {rating}'


@pytest.mark.parametrize('league_slug', ['laliga', 'seriea', 'bundesliga', 'ligue1'])
def test_football_home_league_switching(client, league_slug):
    res = client.get(f'/api/football/home?league={league_slug}')
    assert res.status_code == 200
    data = res.get_json()
    assert data['league']['slug'] == league_slug
    assert len(data['miniStandings']) == 6
    assert len(data['topPerformers']) > 0
    for game in data['current'] + data['upcoming'] + data['recent']:
        assert game['league'] == league_slug


def test_football_home_invalid_and_unknown_slug(client):
    bad = client.get(f'/api/football/home?league={INVALID_SLUG}')
    assert bad.status_code == 400

    unknown = client.get(f'/api/football/home?league={UNKNOWN_SLUG}')
    assert unknown.status_code == 404


def test_football_games_and_today_dynamically_dated(client):
    today_utc = datetime.datetime.now(datetime.timezone.utc).date()
    min_date = (today_utc - datetime.timedelta(days=30)).isoformat()
    max_date = (today_utc + datetime.timedelta(days=30)).isoformat()

    res = client.get('/api/football/games?league=epl')
    assert res.status_code == 200
    games = res.get_json()
    assert isinstance(games, list) and len(games) > 0
    for game in games:
        assert game['league'] == 'epl'
        assert 'cirEvents' not in game
        assert 'date' in game and 'isoDate' in game
        assert min_date <= game['date'] <= max_date, (
            f"Game {game['id']} date {game['date']} not dynamically near {today_utc}"
        )

    res_today = client.get('/api/football/games/today?league=epl')
    assert res_today.status_code == 200
    today_games = res_today.get_json()
    assert isinstance(today_games, list) and len(today_games) > 0
    today_iso = today_utc.isoformat()
    for game in today_games:
        assert game['league'] == 'epl'
        assert game['date'] == today_iso or game['status'] == 'LIVE'


def test_football_game_detail_cir_hydrated(client, live_game_id):
    res = client.get(f'/api/football/games/{live_game_id}')
    assert res.status_code == 200
    game = res.get_json()
    assert game['id'] == live_game_id
    assert 'lineups' in game and 'stats' in game and 'events' in game
    assert 'cirSnapshot' in game
    assert isinstance(game['events'], list) and len(game['events']) > 0
    assert isinstance(game['stats'], dict) and len(game['stats']) > 0

    for side in ('home', 'away'):
        side_lineup = game['lineups'][side]
        assert isinstance(side_lineup, dict)
        starters = side_lineup.get('starters') or side_lineup.get('starting') or []
        assert len(starters) == 11, f'Expected 11 starters for {side}, got {len(starters)}'
        for player in starters:
            assert 'rating' in player, f'Missing CIR rating on starter {player}'
            assert 1.0 <= float(player['rating']) <= 10.0
            assert 'has_participated' in player
            assert 'breakdown' in player


def test_football_game_detail_invalid_and_unknown_id(client):
    assert client.get(f'/api/football/games/{INVALID_SLUG}').status_code == 400
    assert client.get('/api/football/games/g-unknown-match-999').status_code == 404


@pytest.mark.parametrize('slug', ALL_COMPETITIONS)
def test_football_standings_integrity_and_team_resolution(client, slug):
    res = client.get(f'/api/football/standings/{slug}')
    assert res.status_code == 200
    data = res.get_json()
    assert data['league']['slug'] == slug
    assert isinstance(data['zones'], list) and len(data['zones']) > 0
    rows = data['standings']
    assert isinstance(rows, list) and len(rows) > 0

    expected_rank = 1
    for row in rows:
        rank = row.get('rank') or row.get('pos')
        assert rank == expected_rank, f'{slug}: expected rank {expected_rank}, got {rank}'
        expected_rank += 1

        mp, w, d, l = row['mp'], row['w'], row['d'], row['l']
        gf, ga, gd, pts = row['gf'], row['ga'], row['gd'], row['pts']
        assert mp == w + d + l, f"{slug} {row.get('teamSlug')}: mp {mp} != {w}+{d}+{l}"
        assert pts == 3 * w + d, f"{slug} {row.get('teamSlug')}: pts {pts} != 3*{w}+{d}"
        assert gd == gf - ga, f"{slug} {row.get('teamSlug')}: gd {gd} != {gf}-{ga}"

        team_slug = row.get('teamSlug')
        assert team_slug, f'{slug}: row missing teamSlug: {row}'
        team_res = client.get(f'/api/football/teams/{team_slug}')
        assert team_res.status_code == 200, (
            f'{slug}: teamSlug {team_slug} returned HTTP {team_res.status_code}'
        )


def test_football_team_detail_shape_and_errors(client):
    res = client.get('/api/football/teams/arsenal')
    assert res.status_code == 200
    data = res.get_json()
    for key in ('team', 'standings', 'europeStandings', 'squad', 'schedule'):
        assert key in data, f'Missing key {key} in /api/football/teams/arsenal'
    assert data['team']['slug'] == 'arsenal'
    assert isinstance(data['standings'], dict)
    assert isinstance(data['europeStandings'], dict)
    assert isinstance(data['squad'], list) and len(data['squad']) > 0
    assert isinstance(data['schedule'], list) and len(data['schedule']) > 0

    assert client.get(f'/api/football/teams/{INVALID_SLUG}').status_code == 400
    assert client.get('/api/football/teams/nonexistent-club-xyz').status_code == 404


def test_football_players_filtering(client):
    res = client.get('/api/football/players?team=arsenal&position=FWD')
    assert res.status_code == 200
    players = res.get_json()
    assert isinstance(players, list) and len(players) > 0
    for p in players:
        assert p['teamSlug'] == 'arsenal'
        assert p['position'].upper() == 'FWD'


@pytest.mark.parametrize('sport_alias', ['football', 'soccer'])
def test_matches_ratings_endpoint_football_and_soccer(client, live_game_id, sport_alias):
    res = client.get(f'/api/matches/{live_game_id}/ratings?sport={sport_alias}')
    assert res.status_code == 200
    snapshot = res.get_json()
    assert snapshot.get('match_id') == live_game_id
    assert snapshot.get('sport') == 'football'
    assert 'players' in snapshot and isinstance(snapshot['players'], dict)
    assert len(snapshot['players']) > 0
    for pid, pdata in snapshot['players'].items():
        assert 'rating' in pdata, f'Player {pid} missing rating'
        assert 1.0 <= float(pdata['rating']) <= 10.0, f'Player {pid} invalid rating {pdata["rating"]}'
        assert 'has_participated' in pdata
        assert 'breakdown' in pdata


def test_football_matchdays_endpoint_and_dates_filter(client):
    res = client.get('/api/football/matchdays/ucl')
    assert res.status_code == 200
    data = res.get_json()
    assert data['league'] == 'ucl'
    assert isinstance(data['dates'], list)
    assert isinstance(data['pastDates'], list)
    assert isinstance(data['futureDates'], list)
    assert isinstance(data['matchdays'], list)

    assert client.get(f'/api/football/matchdays/{INVALID_SLUG}').status_code == 400
    assert client.get(f'/api/football/matchdays/{UNKNOWN_SLUG}').status_code == 404

    if data['dates']:
        first_date = data['dates'][0]
        g_res = client.get(f'/api/football/games?league=ucl&dates={first_date}')
        assert g_res.status_code == 200
        games = g_res.get_json()
        assert isinstance(games, list)
        for g in games:
            assert g['date'] == first_date

    bad_dates = client.get('/api/football/games?league=ucl&dates=not-a-date')
    assert bad_dates.status_code == 400
