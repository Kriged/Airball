"""
Tests for API-Sports NFL Adapter
"""
import pytest
from backend.app import app

@pytest.fixture
def client():
    app.config['TESTING'] = True
    with app.test_client() as client:
        yield client

def test_nfl_apisports_status(client, monkeypatch):
    from backend.core.cache import cache
    cache.store.pop('nfl:apisports:status', None)
    monkeypatch.setenv('API_SPORTS_KEY', 'secret_prefix_9988_suffix')
    res = client.get('/api/nfl/apisports/status')
    assert res.status_code == 200
    data = res.get_json()
    assert data['status'] == 'active'
    assert data['provider'] == 'API-Sports'
    assert data['is_configured'] is True
    assert data['api_key'] == '***configured***'
    assert 'secret' not in data['api_key']
    assert 'suffix' not in data['api_key']


def test_nfl_apisports_standings_win_pct_calculation(monkeypatch):
    from backend.adapters import apisports_nfl

    sample_payload = {
        'response': [
            {
                'conference': 'American Football Conference',
                'division': 'AFC West',
                'position': 1,
                'team': {'id': 17, 'name': 'Kansas City Chiefs', 'logo': None},
                'games': {'won': 12, 'lost': 5, 'ties': 0},
                'streak': 'W4',
                'points': {'for': 385, 'against': 300, 'difference': 85},
            },
            {
                'conference': 'National Football Conference',
                'division': 'NFC East',
                'position': 2,
                'team': {'id': 1, 'name': 'Tie Team', 'logo': None},
                'games': {'won': 8, 'lost': 8, 'ties': 1},
                'streak': 'L1',
                'points': {'for': 310, 'against': 310, 'difference': 0},
            },
            {
                'conference': 'National Football Conference',
                'division': 'NFC North',
                'position': 3,
                'team': {'id': 2, 'name': 'Zero Games', 'logo': None},
                'games': {'won': 0, 'lost': 0, 'ties': 0},
                'streak': 'W0',
                'points': {'for': 0, 'against': 0, 'difference': 0},
            },
        ]
    }
    monkeypatch.setattr(apisports_nfl, 'fetch_apisports', lambda *args, **kwargs: sample_payload)

    standings = apisports_nfl.get_standings(season=2024)
    kc = standings['AFC'][0]
    assert kc['pct'] == '0.706'
    assert kc['streak'] == 'W4'
    tie_team = standings['NFC'][0]
    assert tie_team['pct'] == '0.500'
    zero_team = standings['NFC'][1]
    assert zero_team['pct'] == '.000'


def test_nfl_apisports_cache_lock_present():
    from backend.adapters import apisports_nfl
    assert hasattr(apisports_nfl, '_MEMORY_CACHE_LOCK')
    with apisports_nfl._MEMORY_CACHE_LOCK:
        assert isinstance(apisports_nfl._MEMORY_CACHE, dict)


def test_nfl_apisports_teams(client):
    res = client.get('/api/nfl/apisports/teams')
    assert res.status_code == 200
    teams = res.get_json()
    assert len(teams) >= 30
    assert any(t.get('code') == 'KC' for t in teams)
    assert any(t.get('code') == 'SF' for t in teams)

def test_nfl_apisports_standings(client):
    res = client.get('/api/nfl/apisports/standings')
    assert res.status_code == 200
    standings = res.get_json()
    assert 'AFC' in standings
    assert 'NFC' in standings
    assert len(standings['AFC']) > 0
    assert len(standings['NFC']) > 0

def test_nfl_apisports_games(client):
    res = client.get('/api/nfl/apisports/games?limit=3')
    assert res.status_code == 200
    games = res.get_json()
    assert isinstance(games, list)
    if games:
        g = games[0]
        assert 'home' in g
        assert 'away' in g
        assert 'status' in g

def test_nfl_apisports_player_search(client):
    res = client.get('/api/nfl/apisports/players?search=Mahomes')
    assert res.status_code == 200
    players = res.get_json()
    assert len(players) >= 1
    assert any('Mahomes' in p['name'] for p in players)

def test_nfl_players_route_with_search(client):
    res = client.get('/api/nfl/players?search=Mahomes')
    assert res.status_code == 200
    players = res.get_json()
    assert len(players) >= 1
    assert any('Mahomes' in p['name'] for p in players)
