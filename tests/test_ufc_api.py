"""
Test UFC Stats API endpoints
"""
import pytest
from backend.app import app

@pytest.fixture
def client():
    app.config['TESTING'] = True
    with app.test_client() as client:
        yield client

def test_ufc_fighters_list(client):
    res = client.get('/api/ufc/fighters?limit=5')
    assert res.status_code == 200
    data = res.get_json()
    assert 'data' in data
    assert len(data['data']) <= 5
    assert data['total'] > 1000

def test_fighters_search_and_filter(client):
    res = client.get('/api/ufc/fighters?search=mcgregor')
    assert res.status_code == 200
    data = res.get_json()
    assert len(data['data']) >= 1
    assert any('McGregor' in f['name'] for f in data['data'])

def test_fighter_details(client):
    res = client.get('/api/ufc/fighters/conor-mcgregor')
    assert res.status_code == 200
    fighter = res.get_json()
    assert 'Conor McGregor' in fighter['name']
    assert 'slpm' in fighter
    assert 'record' in fighter

def test_fighter_stats(client):
    res = client.get('/api/ufc/fighters/conor-mcgregor/stats')
    assert res.status_code == 200
    stats = res.get_json()
    assert 'striking' in stats
    assert 'grappling' in stats
    assert stats['striking']['slpm'] > 0

def test_fighter_compare(client):
    res = client.get('/api/ufc/fighters/compare?fighter1=conor-mcgregor&fighter2=dustin-poirier')
    assert res.status_code == 200
    comp = res.get_json()
    assert 'stats_comparison' in comp
    assert 'advantages' in comp

def test_events_list(client):
    res = client.get('/api/ufc/events?limit=5')
    assert res.status_code == 200
    data = res.get_json()
    assert len(data) > 0 or (isinstance(data, dict) and len(data.get('data', [])) > 0)

def test_fights_list(client):
    res = client.get('/api/ufc/fights?limit=5')
    assert res.status_code == 200
    data = res.get_json()
    assert 'data' in data
    assert len(data['data']) <= 5

def test_stats_leaders_single(client):
    res = client.get('/api/ufc/stats/leaders?stat=slpm&limit=5')
    assert res.status_code == 200
    data = res.get_json()
    assert data['stat'] == 'slpm'
    assert len(data['leaders']) <= 5

def test_stats_overview(client):
    res = client.get('/api/ufc/stats/overview')
    assert res.status_code == 200
    data = res.get_json()
    assert data['total_fighters'] > 1000
    assert 'stances' in data

def test_events_list_default_returns_archive(client):
    # Use format=array to indicate a filtered/parameterised request, which
    # triggers the archive merge path even when ESPN is unavailable.
    res = client.get('/api/ufc/events?format=array')
    assert res.status_code == 200
    data = res.get_json()
    assert isinstance(data, list)
    assert len(data) >= 200
    completed = [e for e in data if e.get('status') == 'COMPLETED']
    assert len(completed) >= 200
    first_bouts = completed[0].get('bouts', [])
    assert len(first_bouts) > 0
    # Winner boolean is present
    f1 = first_bouts[0]['fighter1']
    f2 = first_bouts[0]['fighter2']
    assert 'winner' in f1 and 'winner' in f2

def test_fighter_details_includes_fight_history(client):
    res = client.get('/api/ufc/fighters/charles-oliveira')
    assert res.status_code == 200
    data = res.get_json()
    assert 'fights' in data
    assert len(data['fights']) > 0
    first_fight = data['fights'][0]
    assert 'result' in first_fight
    assert 'opponent' in first_fight
    assert 'event' in first_fight

def test_fights_search_by_year_and_query(client):
    res = client.get('/api/ufc/fights?year=2024&limit=10')
    assert res.status_code == 200
    data = res.get_json()
    assert len(data['data']) > 0
    assert all(f.get('date', '').startswith('2024') for f in data['data'])


def test_ufc_invalid_int_query_params_do_not_500(client):
    endpoints = [
        '/api/ufc/fighters?offset=notanumber',
        '/api/ufc/events?offset=invalid&year=2024',
        '/api/ufc/fights?offset=xyz',
        '/api/ufc/stats/leaders?stat=slpm&min_fights=invalid',
    ]
    for url in endpoints:
        res = client.get(url)
        assert res.status_code == 200, f"Expected 200 for {url}, got {res.status_code}"


def test_split_card_segments_small_card_hides_prelims():
    from backend.adapters.espn_ufc import _split_card_segments

    bouts = [
        {'id': str(i), 'startTime': '2026-12-13T03:00Z'}
        for i in range(5)
    ]
    main_card, prelims, prelims_announced = _split_card_segments(bouts)
    assert len(main_card) == 5
    assert prelims == []
    assert prelims_announced is False
    assert main_card[0].get('isMainEvent') is True
    assert all(b.get('cardSegment') == 'main' for b in main_card)


def test_split_card_segments_multi_start_time_splits_main_and_prelims():
    from backend.adapters.espn_ufc import _split_card_segments

    main_bouts = [
        {'id': f'm{i}', 'startTime': '2026-12-13T03:00Z'}
        for i in range(5)
    ]
    prelim_bouts = [
        {'id': f'p{i}', 'startTime': '2026-12-13T00:00Z'}
        for i in range(6)
    ]
    bouts = main_bouts + prelim_bouts
    main_card, prelims, prelims_announced = _split_card_segments(bouts)

    assert prelims_announced is True
    assert len(main_card) == 5
    assert len(prelims) == 6
    assert main_card[0].get('isMainEvent') is True
    assert all(b.get('cardSegment') == 'main' for b in main_card)
    assert all(b.get('cardSegment') == 'prelims' for b in prelims)


def test_split_card_segments_seven_plus_single_start_time():
    from backend.adapters.espn_ufc import _split_card_segments

    bouts = [
        {'id': str(i), 'startTime': '2026-12-13T03:00Z'}
        for i in range(8)
    ]
    main_card, prelims, prelims_announced = _split_card_segments(bouts)
    assert prelims_announced is True
    assert len(main_card) == 5
    assert len(prelims) == 3


def test_ufc_calendar_endpoint(client):
    res = client.get('/api/ufc/calendar')
    assert res.status_code == 200
    data = res.get_json()
    assert 'defaultEventId' in data
    assert data.get('pastMonths') == 6
    assert isinstance(data.get('events'), list)
    dates = [(e.get('date', ''), e.get('isoDate', '')) for e in data['events']]
    assert dates == sorted(dates)


def test_ufc_matchup_endpoint(client):
    res = client.get('/api/ufc/matchup?f1_name=Conor+McGregor&f2_name=Dustin+Poirier')
    assert res.status_code == 200
    data = res.get_json()
    assert 'fighter1' in data and 'fighter2' in data
    for key in ('fighter1', 'fighter2'):
        fighter = data[key]
        for field in ('height', 'reach', 'age', 'record', 'lastFiveFights'):
            assert field in fighter, f"Missing {field} on {key}"
        assert isinstance(fighter['lastFiveFights'], list)
        assert 0 < len(fighter['lastFiveFights']) <= 5
