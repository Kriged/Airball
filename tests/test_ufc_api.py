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


def _sample_ufc_com_rankings_html():
    p4p_block = """
    <div class="view-grouping">
      <div class="view-grouping-header"><span>Men&#039;s Pound-for-Pound</span> Top Rank</div>
      <div class="view-grouping-content">
        <table>
          <caption>
            <div class="rankings--athlete--champion">
              <div class="info">
                <h4>Top Rank</h4>
                <h5><a href="/athlete/islam-makhachev">Islam Makhachev</a></h5>
              </div>
              <img src="https://www.ufc.com/images/islam-p4p.png" alt="Islam Makhachev" />
            </div>
          </caption>
          <tbody>
            <tr>
              <td class="views-field views-field-weight-class-rank">1</td>
              <td class="views-field views-field-title"><a href="/athlete/islam-makhachev">Islam Makhachev</a></td>
              <td class="views-field views-field-weight-class-rank-change"></td>
            </tr>
            <tr>
              <td class="views-field views-field-weight-class-rank">2</td>
              <td class="views-field views-field-title"><a href="/athlete/jon-jones">Jon Jones</a></td>
              <td class="views-field views-field-weight-class-rank-change"><span class="athlete-rankings--rank-increase"></span> 1</td>
            </tr>
            <tr>
              <td class="views-field views-field-weight-class-rank">3</td>
              <td class="views-field views-field-title"><a href="/athlete/ilia-topuria">Ilia Topuria</a></td>
              <td class="views-field views-field-weight-class-rank-change"><span class="athlete-rankings--rank-decrease">4</span></td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
    """
    lw_block = """
    <div class="view-grouping">
      <div class="view-grouping-header"><span>Lightweight</span></div>
      <div class="view-grouping-content">
        <div class="rankings--athlete--champion">
          <h4>Champion</h4>
          <h5><a href="/athlete/islam-makhachev">Islam Makhachev</a></h5>
          <img src="/images/islam-belt.png" alt="Islam Makhachev" />
        </div>
        <table>
          <tbody>
            <tr>
              <td class="views-field views-field-weight-class-rank">1</td>
              <td class="views-field views-field-title"><a href="/athlete/arman-tsarukyan">Arman Tsarukyan</a></td>
              <td class="views-field views-field-weight-class-rank-change">-</td>
            </tr>
            <tr>
              <td class="views-field views-field-weight-class-rank">2</td>
              <td class="views-field views-field-title"><a href="/athlete/charles-oliveira">Charles Oliveira</a></td>
              <td class="views-field views-field-weight-class-rank-change"><span class="athlete-rankings--rank-increase">1</span></td>
            </tr>
            <tr>
              <td class="views-field views-field-weight-class-rank">3</td>
              <td class="views-field views-field-title"><a href="/athlete/justin-gaethje">Justin Gaethje</a></td>
              <td class="views-field views-field-weight-class-rank-change"><span class="athlete-rankings--rank-decrease">4</span></td>
            </tr>
            <tr>
              <td class="views-field views-field-weight-class-rank">15</td>
              <td class="views-field views-field-title"><a href="/athlete/paddy-pimblett">Paddy Pimblett</a></td>
              <td class="views-field views-field-weight-class-rank-change">NR</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
    """
    lhw_block = """
    <div class="view-grouping">
      <div class="view-grouping-header"><span>Light Heavyweight</span></div>
      <div class="view-grouping-content">
        <div class="rankings--athlete--champion">
          <h4>Interim Champion</h4>
          <h5><a href="/athlete/magomed-ankalaev">Magomed Ankalaev</a></h5>
          <img src="https://www.ufc.com/images/ankalaev-belt.png" alt="Magomed Ankalaev" />
        </div>
        <table>
          <tbody>
            <tr>
              <td class="views-field views-field-weight-class-rank">1</td>
              <td class="views-field views-field-title"><a href="/athlete/alex-pereira">Alex Pereira</a></td>
              <td class="views-field views-field-weight-class-rank-change">-</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
    """
    wbw_block = """
    <div class="view-grouping">
      <div class="view-grouping-header"><span>Women&#039;s Bantamweight</span></div>
      <div class="view-grouping-content">
        <div class="rankings--athlete--champion">
          <h4>Champion</h4>
          <h5><a href="/athlete/julianna-pena">Julianna Pena</a></h5>
          <img src="https://www.ufc.com/images/pena-belt.png" alt="Julianna Pena" />
        </div>
        <table>
          <tbody>
            <tr>
              <td class="views-field views-field-weight-class-rank">1</td>
              <td class="views-field views-field-title"><a href="/athlete/kayla-harrison">Kayla Harrison</a></td>
              <td class="views-field views-field-weight-class-rank-change"><span class="athlete-rankings--rank-increase">1</span></td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
    """
    return f"""
    <html>
      <body>
        <p>Last updated: Tuesday, May 20, 2025</p>
        {p4p_block}
        {lw_block}
        {lw_block}
        {lhw_block}
        {wbw_block}
      </body>
    </html>
    """


def test_ufc_rankings_parses_ufc_com_html(monkeypatch):
    from types import SimpleNamespace
    from backend.adapters import espn_ufc

    sample_html = _sample_ufc_com_rankings_html()
    captured = {}

    def fake_get(url, **kwargs):
        captured['url'] = url
        captured['kwargs'] = kwargs
        return SimpleNamespace(status_code=200, text=sample_html)

    monkeypatch.setattr(espn_ufc.session, 'get', fake_get)

    data = espn_ufc.compute_ufc_rankings()

    assert captured['url'] == 'https://www.ufc.com/rankings'
    assert captured['kwargs'].get('timeout') == 12
    assert 'User-Agent' in captured['kwargs'].get('headers', {})

    meta = data['_meta']
    assert meta['source'] == 'ufc.com'
    assert meta['sourceUrl'] == 'https://www.ufc.com/rankings'
    assert meta['lastUpdated'] == 'Tuesday, May 20, 2025'
    assert meta['men']['p4pKey'] == "Men's Pound for Pound"
    assert len(meta['men']['weightClasses']) == 8
    assert meta['women']['p4pKey'] == "Women's Pound for Pound"
    assert len(meta['women']['weightClasses']) == 3

    # P4P #1 is enriched with photo & champion status without being duplicated
    p4p = data["Men's Pound for Pound"]
    assert len(p4p) == 3
    assert p4p[0]['rank'] == 1
    assert p4p[0]['name'] == 'Islam Makhachev'
    assert p4p[0]['isChampion'] is True
    assert p4p[0]['photoUrl'] == 'https://www.ufc.com/images/islam-p4p.png'
    assert p4p[0]['trend'] == '-'
    assert p4p[1]['trend'] == '+1'
    assert p4p[2]['trend'] == '-4'

    # Lightweight is deduplicated, champion at rank 0 with belt photo & enrichment
    lw = data['Lightweight']
    assert len(lw) == 5
    champ = lw[0]
    assert champ['rank'] == 0
    assert champ['name'] == 'Islam Makhachev'
    assert champ['isChampion'] is True
    assert champ['isInterim'] is False
    assert champ['photoUrl'] == 'https://www.ufc.com/images/islam-belt.png'
    assert champ['slug'] == 'islam-makhachev'
    assert champ['ufcUrl'] == 'https://www.ufc.com/athlete/islam-makhachev'
    assert champ['fighterId'] == 'islam-makhachev'
    assert champ['record']

    assert lw[1]['trend'] == '-'
    assert lw[2]['name'] == 'Charles Oliveira'
    assert lw[2]['trend'] == '+1'
    assert lw[2]['fighterId']
    assert lw[2]['record']
    assert lw[3]['trend'] == '-4'
    assert lw[4]['trend'] == 'NR'

    # Exact division matching: Light Heavyweight does not pollute Heavyweight,
    # and Women's Bantamweight does not pollute Bantamweight
    lhw = data['Light Heavyweight']
    assert len(lhw) == 2
    assert lhw[0]['isChampion'] is True
    assert lhw[0]['isInterim'] is True
    assert data['Heavyweight'] == []
    assert len(data["Women's Bantamweight"]) == 2
    assert data['Bantamweight'] == []


def test_ufc_rankings_espn_fallback_division_mapping(monkeypatch):
    from types import SimpleNamespace
    from backend.adapters import espn_ufc

    espn_payload = {
        'rankings': [
            {
                'name': 'Light Heavyweight Champion',
                'ranks': [
                    {
                        'current': 1,
                        'recordSummary': '12-2-0',
                        'athlete': {'displayName': 'Alex Pereira', 'headshot': 'https://espn/ap.png'},
                    }
                ],
            },
            {
                'name': 'Heavyweight',
                'ranks': [
                    {
                        'current': 1,
                        'recordSummary': '15-3-0',
                        'athlete': {'displayName': 'Tom Aspinall', 'headshot': 'https://espn/ta.png'},
                    }
                ],
            },
            {
                'name': "Women's Bantamweight",
                'ranks': [
                    {
                        'current': 1,
                        'recordSummary': '14-2-0',
                        'athlete': {'displayName': 'Kayla Harrison', 'headshot': 'https://espn/kh.png'},
                    }
                ],
            },
            {
                'name': 'Bantamweight',
                'ranks': [
                    {
                        'current': 1,
                        'recordSummary': '18-4-0',
                        'athlete': {'displayName': 'Merab Dvalishvili', 'headshot': 'https://espn/md.png'},
                    }
                ],
            },
            {
                'name': "Women's Pound for Pound",
                'ranks': [
                    {
                        'current': 1,
                        'recordSummary': '24-4-1',
                        'athlete': {'displayName': 'Valentina Shevchenko', 'headshot': 'https://espn/vs.png'},
                    }
                ],
            },
        ]
    }

    def fake_get(url, **kwargs):
        if 'ufc.com' in url:
            raise RuntimeError('ufc.com unavailable')
        return SimpleNamespace(status_code=200, json=lambda: espn_payload)

    monkeypatch.setattr(espn_ufc.session, 'get', fake_get)

    data = espn_ufc.compute_ufc_rankings()

    assert data['_meta']['source'] == 'espn'
    assert [f['name'] for f in data['Light Heavyweight']] == ['Alex Pereira']
    assert [f['name'] for f in data['Heavyweight']] == ['Tom Aspinall']
    assert [f['name'] for f in data["Women's Bantamweight"]] == ['Kayla Harrison']
    assert [f['name'] for f in data['Bantamweight']] == ['Merab Dvalishvili']
    assert [f['name'] for f in data["Women's Pound for Pound"]] == ['Valentina Shevchenko']
    assert data["Men's Pound for Pound"] == []


def test_ufc_rankings_endpoint(client, monkeypatch):
    from types import SimpleNamespace
    from backend.adapters import espn_ufc
    from backend.core.cache import cache

    sample_html = _sample_ufc_com_rankings_html()
    cache.store.pop('ufc:rankings', None)
    monkeypatch.setattr(
        espn_ufc.session,
        'get',
        lambda url, **kwargs: SimpleNamespace(status_code=200, text=sample_html),
    )

    res = client.get('/api/ufc/rankings')
    assert res.status_code == 200
    data = res.get_json()
    assert isinstance(data, dict)
    assert data.get('_meta', {}).get('source') == 'ufc.com'
    assert len(data.get('Lightweight', [])) == 5
    cache.store.pop('ufc:rankings', None)


def _sample_espn_core_fight_stats_payload(kd=1, sig_l=59, sig_a=121, tot_l=65, tot_a=129, td_l=2, td_a=4, sub=1, ctrl='3:25', rev=1):
    return {
        'splits': {
            'categories': [
                {
                    'name': 'general',
                    'stats': [
                        {'name': 'knockDowns', 'value': float(kd), 'displayValue': str(kd)},
                        {'name': 'sigStrikesLanded', 'value': float(sig_l), 'displayValue': str(sig_l)},
                        {'name': 'sigStrikesAttempted', 'value': float(sig_a), 'displayValue': str(sig_a)},
                        {'name': 'totalStrikesLanded', 'value': float(tot_l), 'displayValue': str(tot_l)},
                        {'name': 'totalStrikesAttempted', 'value': float(tot_a), 'displayValue': str(tot_a)},
                        {'name': 'sigDistanceHeadStrikesLanded', 'value': 20.0, 'displayValue': '20'},
                        {'name': 'sigDistanceHeadStrikesAttempted', 'value': 50.0, 'displayValue': '50'},
                        {'name': 'sigDistanceBodyStrikesLanded', 'value': 15.0, 'displayValue': '15'},
                        {'name': 'sigDistanceBodyStrikesAttempted', 'value': 25.0, 'displayValue': '25'},
                        {'name': 'sigDistanceLegStrikesLanded', 'value': 10.0, 'displayValue': '10'},
                        {'name': 'sigDistanceLegStrikesAttempted', 'value': 12.0, 'displayValue': '12'},
                        {'name': 'sigClinchHeadStrikesLanded', 'value': 4.0, 'displayValue': '4'},
                        {'name': 'sigClinchHeadStrikesAttempted', 'value': 6.0, 'displayValue': '6'},
                        {'name': 'sigClinchBodyStrikesLanded', 'value': 3.0, 'displayValue': '3'},
                        {'name': 'sigClinchBodyStrikesAttempted', 'value': 4.0, 'displayValue': '4'},
                        {'name': 'sigClinchLegStrikesLanded', 'value': 2.0, 'displayValue': '2'},
                        {'name': 'sigClinchLegStrikesAttempted', 'value': 2.0, 'displayValue': '2'},
                        {'name': 'sigGroundHeadStrikesLanded', 'value': 5.0, 'displayValue': '5'},
                        {'name': 'sigGroundHeadStrikesAttempted', 'value': 8.0, 'displayValue': '8'},
                        {'name': 'sigGroundBodyStrikesLanded', 'value': 0.0, 'displayValue': '0'},
                        {'name': 'sigGroundBodyStrikesAttempted', 'value': 0.0, 'displayValue': '0'},
                        {'name': 'sigGroundLegStrikesLanded', 'value': 0.0, 'displayValue': '0'},
                        {'name': 'sigGroundLegStrikesAttempted', 'value': 0.0, 'displayValue': '0'},
                        {'name': 'takedownsLanded', 'value': float(td_l), 'displayValue': str(td_l)},
                        {'name': 'takedownsAttempted', 'value': float(td_a), 'displayValue': str(td_a)},
                        {'name': 'takedownAccuracy', 'value': 0.5, 'displayValue': '0.50'},
                        {'name': 'submissions', 'value': float(sub), 'displayValue': str(sub)},
                        {'name': 'reversals', 'value': float(rev), 'displayValue': str(rev)},
                        {'name': 'timeInControl', 'value': 205.0, 'displayValue': ctrl},
                    ],
                }
            ]
        }
    }


def test_parse_espn_core_fight_stats():
    from backend.adapters.espn_ufc import _parse_espn_core_fight_stats

    parsed = _parse_espn_core_fight_stats(_sample_espn_core_fight_stats_payload())
    assert parsed is not None
    assert parsed['knockdowns'] == 1
    assert parsed['sigStrikesLanded'] == 59
    assert parsed['sigStrikesAttempted'] == 121
    assert parsed['totalStrikesLanded'] == 65
    assert parsed['totalStrikesAttempted'] == 129
    assert parsed['takedownsLanded'] == 2
    assert parsed['takedownsAttempted'] == 4
    assert parsed['takedownAccuracy'] == 50.0
    assert parsed['submissions'] == 1
    assert parsed['reversals'] == 1
    assert parsed['controlTime'] == '3:25'
    # Target breakdowns summed across distance + clinch + ground
    assert parsed['headStrikesLanded'] == 29
    assert parsed['headStrikesAttempted'] == 64
    assert parsed['bodyStrikesLanded'] == 18
    assert parsed['bodyStrikesAttempted'] == 29
    assert parsed['legStrikesLanded'] == 12
    assert parsed['legStrikesAttempted'] == 14
    # Position breakdowns
    assert parsed['distanceStrikesLanded'] == 45
    assert parsed['distanceStrikesAttempted'] == 87
    assert parsed['clinchStrikesLanded'] == 9
    assert parsed['clinchStrikesAttempted'] == 12
    assert parsed['groundStrikesLanded'] == 5
    assert parsed['groundStrikesAttempted'] == 8

    assert _parse_espn_core_fight_stats({'splits': {'categories': []}}) is None
    assert _parse_espn_core_fight_stats({}) is None


def test_ufc_bout_stats_endpoint(client, monkeypatch):
    from types import SimpleNamespace
    from backend.adapters import espn_ufc
    from backend.core.cache import cache

    cache_key = 'ufc:bout_stats_v1_600057024_401836543'
    cache.store.pop(cache_key, None)

    def fake_get(url, **kwargs):
        if '/competitors/3022345/statistics' in url:
            return SimpleNamespace(
                status_code=200,
                json=lambda: _sample_espn_core_fight_stats_payload(kd=2, sig_l=144, sig_a=254, tot_l=200, tot_a=313, td_l=3, td_a=3, sub=0, ctrl='5:55', rev=0),
            )
        if '/competitors/4008549/statistics' in url:
            return SimpleNamespace(
                status_code=200,
                json=lambda: _sample_espn_core_fight_stats_payload(kd=0, sig_l=156, sig_a=311, tot_l=170, tot_a=326, td_l=0, td_a=5, sub=0, ctrl='0:48', rev=0),
            )
        return SimpleNamespace(status_code=404, json=lambda: {})

    monkeypatch.setattr(espn_ufc.session, 'get', fake_get)

    res = client.get('/api/ufc/bouts/401836543/stats?event_id=600057024&f1_id=3022345&f2_id=4008549&f1_name=Justin+Gaethje&f2_name=Paddy+Pimblett')
    assert res.status_code == 200
    data = res.get_json()
    assert data['available'] is True
    assert data['source'] == 'espn_core'
    assert data['fighter1']['stats']['knockdowns'] == 2
    assert data['fighter1']['stats']['sigStrikesLanded'] == 144
    assert data['fighter1']['stats']['controlTime'] == '5:55'
    assert data['fighter2']['stats']['sigStrikesLanded'] == 156
    assert data['fighter2']['stats']['takedownsAttempted'] == 5
    cache.store.pop(cache_key, None)


def test_ufc_bout_stats_unavailable_never_fabricates(client, monkeypatch):
    from types import SimpleNamespace
    from backend.adapters import espn_ufc
    from backend.core.cache import cache

    cache_key = 'ufc:bout_stats_v1_999999_888888'
    cache.store.pop(cache_key, None)
    monkeypatch.setattr(espn_ufc.session, 'get', lambda url, **kwargs: SimpleNamespace(status_code=404, json=lambda: {}))

    res = client.get('/api/ufc/bouts/888888/stats?event_id=999999&f1_id=111&f2_id=222')
    assert res.status_code == 200
    data = res.get_json()
    assert data['available'] is False
    assert data['source'] is None
    assert data['fighter1']['stats'] is None
    assert data['fighter2']['stats'] is None
    cache.store.pop(cache_key, None)


def test_ufc_bout_stats_invalid_id(client):
    res = client.get('/api/ufc/bouts/bad$id!/stats')
    assert res.status_code == 400
