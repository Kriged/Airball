"""
UFC Stats API Adapter
Implements the UFC REST API specification based on https://github.com/malichetty/ufc-stats-api:
- Fighters: list, search, filters, pagination, sort_by
- Fighter details: career stats, physical attributes, fight history
- Fighter career stats: striking, grappling, physical breakdown
- Fighter compare: head-to-head comparison with advantage analysis
- Events: upcoming, live, and historical events with full fight cards
- Fights: list fights, round-by-round statistics
- Stats leaders: slpm, str_acc, sapm, str_def, td_avg, td_acc, sub_avg, wins
- Database overview: totals, champions, stances breakdown
- Rankings: live official division & P4P rankings via ESPN MMA API
"""
import os
import json
import re
import html
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone, timedelta
from flask import request, jsonify
from backend.core.cache import cache as _default_cache
from backend.core.provider_client import ProviderUnavailableError, session
from backend.core.security import SAFE_SLUG_REGEX
from backend.cir_engine.adapter import hydrate_ufc_bout_from_data
from backend.cir_engine.registry import cir_registry
from backend.adapters.espn_nba import _get_fresh_cached
from backend.adapters.espn_nfl import _apply_cir_snapshot_deltas

UFC_BASE = "https://site.api.espn.com/apis/site/v2/sports/mma/ufc"
UFC_CORE_BASE = "https://sports.core.api.espn.com/v2/sports/mma/leagues/ufc"
DATA_DIR = os.path.join(os.path.dirname(os.path.dirname(__file__)), 'data', 'ufc')

# In-memory storage loaded once at startup
FIGHTERS = []
EVENTS = []
FIGHTS = []
OVERVIEW = {}
FIGHTERS_BY_ID = {}
FIGHTERS_BY_NAME = {}
EVENTS_BY_ID = {}
FIGHTS_BY_ID = {}
FIGHTS_BY_FIGHTER_NAME = {}

WEIGHT_CLASSES = [
    'Heavyweight', 'Light Heavyweight', 'Middleweight', 'Welterweight',
    'Lightweight', 'Featherweight', 'Bantamweight', 'Flyweight',
    "Women's Featherweight", "Women's Bantamweight", "Women's Flyweight", "Women's Strawweight"
]


def load_ufc_data():
    """Load pre-compiled UFC datasets from disk."""
    global FIGHTERS, EVENTS, FIGHTS, OVERVIEW, FIGHTERS_BY_ID, FIGHTERS_BY_NAME, EVENTS_BY_ID, FIGHTS_BY_ID, FIGHTS_BY_FIGHTER_NAME
    
    fighters_path = os.path.join(DATA_DIR, 'fighters.json')
    events_path = os.path.join(DATA_DIR, 'events.json')
    fights_path = os.path.join(DATA_DIR, 'fights.json')
    overview_path = os.path.join(DATA_DIR, 'overview.json')

    if os.path.exists(fighters_path):
        try:
            with open(fighters_path, 'r', encoding='utf-8') as f:
                FIGHTERS = json.load(f)
                FIGHTERS_BY_ID = {f['id']: f for f in FIGHTERS if f.get('id')}
                FIGHTERS_BY_NAME = {f['name'].lower(): f for f in FIGHTERS if f.get('name')}
        except Exception as e:
            print(f"[UFC] Error loading fighters: {e}")

    if os.path.exists(events_path):
        try:
            with open(events_path, 'r', encoding='utf-8') as f:
                EVENTS = json.load(f)
                EVENTS_BY_ID = {str(e['id']): e for e in EVENTS if e.get('id')}
        except Exception as e:
            print(f"[UFC] Error loading events: {e}")

    if os.path.exists(fights_path):
        try:
            with open(fights_path, 'r', encoding='utf-8') as f:
                FIGHTS = json.load(f)
                FIGHTS_BY_ID = {str(f['id']): f for f in FIGHTS if f.get('id')}
                FIGHTS_BY_FIGHTER_NAME = {}
                for fight in FIGHTS:
                    n1 = fight.get('fighter1', {}).get('name', '').strip().lower()
                    n2 = fight.get('fighter2', {}).get('name', '').strip().lower()
                    if n1:
                        FIGHTS_BY_FIGHTER_NAME.setdefault(n1, []).append(fight)
                    if n2:
                        FIGHTS_BY_FIGHTER_NAME.setdefault(n2, []).append(fight)
        except Exception as e:
            print(f"[UFC] Error loading fights: {e}")

    if os.path.exists(overview_path):
        try:
            with open(overview_path, 'r', encoding='utf-8') as f:
                OVERVIEW = json.load(f)
        except Exception as e:
            print(f"[UFC] Error loading overview: {e}")

    print(f"[UFC] Loaded {len(FIGHTERS)} fighters, {len(EVENTS)} events, {len(FIGHTS)} fights")


# Initialize data on module load
load_ufc_data()


# ---------------------------------------------------------------------------
# COMPUTE FUNCTIONS
# ---------------------------------------------------------------------------

def compute_ufc_fighters():
    """Returns all fighters (used for cache prewarming)."""
    return FIGHTERS


def _split_card_segments(bouts):
    """Split a Main-Event-first bout list into mainCard and prelims segments."""
    if not bouts:
        return [], [], False

    bouts[0]['isMainEvent'] = True
    unique_times = {b.get('startTime') for b in bouts if b.get('startTime')}

    if len(unique_times) >= 2 and len(bouts) >= 7:
        latest_time = max(unique_times)
        latest_bouts = [b for b in bouts if b.get('startTime') == latest_time]
        if len(latest_bouts) > 6:
            main_card = bouts[:5]
            prelims = bouts[5:]
        else:
            main_card = latest_bouts
            prelims = [b for b in bouts if b.get('startTime') != latest_time]
        prelims_announced = True
    elif len(bouts) >= 7:
        main_card = bouts[:5]
        prelims = bouts[5:]
        prelims_announced = True
    else:
        main_card = list(bouts)
        prelims = []
        prelims_announced = False

    for b in main_card:
        b['cardSegment'] = 'main'
    for b in prelims:
        b['cardSegment'] = 'prelims'

    return main_card, prelims, prelims_announced


def _normalize_ufc_method(raw):
    """Normalize ESPN bout finish method strings."""
    if not raw:
        return ''
    low = str(raw).lower()
    if 'kotko' in low or 'ko/tko' in low or 'knockout' in low or 'tko' in low:
        return 'KO/TKO'
    if 'submission' in low:
        return 'Submission'
    if 'decision' in low:
        return 'Decision'
    return str(raw)


def _extract_fighter_entry(f):
    """Extract normalized fighter object from an ESPN competitor dict."""
    ath = f.get('athlete', {}) or {}
    records = f.get('records')
    rec_summary = ''
    if isinstance(records, list) and records:
        rec_summary = (records[0] or {}).get('summary', '')
    return {
        'id': str(f.get('id') or ath.get('id') or ''),
        'name': ath.get('displayName', f.get('team', {}).get('name', 'TBD')),
        'winner': f.get('winner', False),
        'record': rec_summary or f.get('record', ''),
        'photoUrl': ath.get('headshot', {}).get('href', ''),
        'flag': ath.get('flag', {}).get('href', ''),
    }


def _ensure_card_segments(ev):
    """Return a shallow copy of an event dict with card segment fields populated."""
    ev_copy = dict(ev)
    if 'mainCard' not in ev_copy or 'prelimsAnnounced' not in ev_copy:
        bouts = [dict(b) for b in ev_copy.get('bouts', [])]
        main_card, prelims, prelims_announced = _split_card_segments(bouts)
        ev_copy['bouts'] = bouts
        if 'fightCard' not in ev_copy:
            ev_copy['fightCard'] = bouts
        ev_copy['mainCard'] = main_card
        ev_copy['prelims'] = prelims
        ev_copy['prelimsAnnounced'] = prelims_announced
    return ev_copy


def _fetch_ufc_scoreboard_window(start_dt, end_dt):
    """Fetch and normalize UFC scoreboard events for a <=365-day date window."""
    dates_param = f"{start_dt.strftime('%Y%m%d')}-{end_dt.strftime('%Y%m%d')}"
    url = f"{UFC_BASE}/scoreboard?dates={dates_param}"
    resp = session.get(url, timeout=10)
    if hasattr(resp, 'raise_for_status'):
        resp.raise_for_status()
    d = resp.json()
    events = []
    for ev in d.get('events', []):
        comps = ev.get('competitions', []) or []
        primary_comp = comps[0] if comps else {}
        status_name = ev.get('status', {}).get('type', {}).get('name', '')
        status = 'UPCOMING'
        if status_name == 'STATUS_FINAL' or ev.get('status', {}).get('type', {}).get('completed'):
            status = 'COMPLETED'
        elif status_name == 'STATUS_CANCELED':
            status = 'CANCELED'
        elif status_name == 'STATUS_POSTPONED':
            status = 'POSTPONED'
        elif ev.get('status', {}).get('type', {}).get('state') == 'in' or status_name == 'STATUS_IN_PROGRESS':
            status = 'LIVE'

        # Extract all bouts in reverse order so Main Event is bouts[0]
        bouts = []
        for comp in reversed(comps):
            competitors = comp.get('competitors', [])
            if len(competitors) < 2:
                continue
            fighter1 = competitors[0]
            fighter2 = competitors[1]

            comp_status = comp.get('status', {}) or {}
            bout_status = comp_status.get('type', {}) or {}
            bout_status_name = bout_status.get('name', '')
            if bout_status_name == 'STATUS_CANCELED':
                result = 'Canceled'
            elif bout_status_name == 'STATUS_POSTPONED':
                result = 'Postponed'
            elif (bout_status_name == 'STATUS_FINAL' or bout_status.get('completed')) and not fighter1.get('winner') and not fighter2.get('winner'):
                result = 'Draw / No Contest'
            else:
                result = bout_status.get('detail', '')

            res_obj = comp_status.get('result') or {}
            method = _normalize_ufc_method(res_obj.get('displayName') or res_obj.get('name', ''))
            if not method:
                for det in comp.get('details', []) or []:
                    det_type = (det.get('type') or {}).get('text', '') or str(det.get('type', ''))
                    norm = _normalize_ufc_method(det_type)
                    if norm in ('KO/TKO', 'Submission', 'Decision'):
                        method = norm
                        break

            bouts.append({
                'id': str(comp.get('id', '')),
                'eventId': str(ev.get('id', '')),
                'startTime': comp.get('date', ''),
                'weightClass': comp.get('type', {}).get('text', ''),
                'rounds': comp.get('format', {}).get('regulation', {}).get('periods', 3),
                'round': comp_status.get('period', 0),
                'time': comp_status.get('displayClock', ''),
                'method': method,
                'fighter1': _extract_fighter_entry(fighter1),
                'fighter2': _extract_fighter_entry(fighter2),
                'result': result,
            })

        main_card, prelims, prelims_announced = _split_card_segments(bouts)
        venue = ''
        for c in reversed(comps):
            venue = c.get('venue', {}).get('fullName', '')
            if venue:
                break
        if not venue:
            venue = primary_comp.get('venue', {}).get('fullName', 'UFC Arena')

        ev_date = ev.get('date', '')
        events.append({
            'id': ev['id'],
            'name': ev.get('name', ev.get('shortName', 'UFC Event')),
            'shortName': ev.get('shortName', ''),
            'date': ev_date.split('T')[0] if ev_date else '',
            'isoDate': ev_date,
            'startTime': ev_date,
            'venue': venue,
            'status': status,
            'bouts': bouts,
            'fightCard': bouts,
            'mainCard': main_card,
            'prelims': prelims,
            'prelimsAnnounced': prelims_announced,
        })
    return events


def compute_ufc_events(days_back=183, days_ahead=182):
    """Fetch upcoming and recent UFC events from ESPN within a <=365-day window."""
    now = datetime.now(timezone.utc)
    return _fetch_ufc_scoreboard_window(
        now - timedelta(days=days_back),
        now + timedelta(days=days_ahead),
    )


def compute_ufc_calendar_events():
    """Fetch UFC calendar events using two parallel <=365-day windows and deduplicate by id."""
    now = datetime.now(timezone.utc)
    windows = [
        (now - timedelta(days=183), now),
        (now + timedelta(days=1), now + timedelta(days=365)),
    ]
    merged = {}
    errors = []
    with ThreadPoolExecutor(max_workers=2) as executor:
        futures = [
            executor.submit(_fetch_ufc_scoreboard_window, start_dt, end_dt)
            for start_dt, end_dt in windows
        ]
        for fut in futures:
            try:
                for ev in fut.result():
                    eid = str(ev.get('id', ''))
                    if eid:
                        merged[eid] = ev
            except Exception as exc:
                errors.append(exc)
    if len(errors) == len(windows):
        raise errors[0]
    return list(merged.values())


def compute_ufc_event_detail(event_id, cache_store=None):
    """Fetch detailed event info including fight card."""
    eid = str(event_id)
    active_cache = cache_store or _default_cache
    today_str = datetime.now(timezone.utc).strftime('%Y-%m-%d')

    # Check cached live scoreboard/calendar events first
    for cache_key in ('ufc:calendar_events', 'ufc:events'):
        cached_list = active_cache.get(cache_key) if active_cache else None
        if isinstance(cached_list, list):
            for cev in cached_list:
                if str(cev.get('id', '')) == eid:
                    return _enrich_ufc_event_cir(_ensure_card_segments(cev), active_cache)

    # Check loaded archive events, refreshing if marked UPCOMING in the past
    archive_ev = EVENTS_BY_ID.get(eid)
    if archive_ev:
        ev_date = (archive_ev.get('date') or '')[:10]
        is_stale_upcoming = archive_ev.get('status') == 'UPCOMING' and bool(ev_date) and ev_date < today_str
        if not is_stale_upcoming:
            return _enrich_ufc_event_cir(_ensure_card_segments(archive_ev), active_cache)
        try:
            ev_dt = datetime.strptime(ev_date, '%Y-%m-%d').replace(tzinfo=timezone.utc)
            for wev in _fetch_ufc_scoreboard_window(ev_dt - timedelta(days=1), ev_dt + timedelta(days=1)):
                if str(wev.get('id', '')) == eid:
                    return _enrich_ufc_event_cir(_ensure_card_segments(wev), active_cache)
        except Exception as e:
            print(f"[UFC] Stale archive scoreboard lookup error for {eid}: {e}")

    # Query ESPN summary endpoint
    url = f"{UFC_BASE}/summary?event={eid}"
    try:
        resp = session.get(url, timeout=10)
        if hasattr(resp, 'raise_for_status'):
            resp.raise_for_status()
        d = resp.json()
        header = d.get('header', {}) or {}
        header_comps = header.get('competitions') or []
        if not header_comps:
            return _enrich_ufc_event_cir(_ensure_card_segments(archive_ev), active_cache) if archive_ev else None
        comps = header_comps[0]
        status_type = comps.get('status', {}).get('type', {})
        status_name = status_type.get('name', '')
        status = 'UPCOMING'
        if status_name == 'STATUS_FINAL' or status_type.get('completed'):
            status = 'COMPLETED'
        elif status_name in ('STATUS_CANCELED', 'STATUS_POSTPONED'):
            status = status_name.replace('STATUS_', '')
        elif status_type.get('state') == 'in':
            status = 'LIVE'

        fight_card = []
        for bout_comp in reversed(header_comps):
            fighters = bout_comp.get('competitors', [])
            if len(fighters) < 2:
                continue
            f1, f2 = fighters[0], fighters[1]
            fight_card.append({
                'id': str(bout_comp.get('id', '')),
                'eventId': eid,
                'startTime': bout_comp.get('date', ''),
                'fighter1': _extract_fighter_entry(f1),
                'fighter2': _extract_fighter_entry(f2),
                'weightClass': bout_comp.get('type', {}).get('text', ''),
                'result': bout_comp.get('status', {}).get('type', {}).get('detail', ''),
                'method': _normalize_ufc_method(
                    bout_comp.get('status', {}).get('result', {}).get('displayName')
                    or bout_comp.get('status', {}).get('result', {}).get('name', '')
                ),
                'round': bout_comp.get('status', {}).get('period', 0),
                'time': bout_comp.get('status', {}).get('displayClock', ''),
            })

        main_card, prelims, prelims_announced = _split_card_segments(fight_card)
        comp_date = comps.get('date', '')
        event_obj = {
            'id': eid,
            'name': header.get('eventName', header.get('season', {}).get('name', 'UFC Event')),
            'date': comp_date.split('T')[0] if comp_date else '',
            'isoDate': comp_date,
            'startTime': comp_date,
            'venue': comps.get('venue', {}).get('fullName', 'UFC Arena'),
            'status': status,
            'bouts': fight_card,
            'fightCard': fight_card,
            'mainCard': main_card,
            'prelims': prelims,
            'prelimsAnnounced': prelims_announced,
        }
        return _enrich_ufc_event_cir(event_obj, active_cache)
    except Exception as e:
        print(f"[UFC] Event detail fetch error: {e}")
        return _enrich_ufc_event_cir(_ensure_card_segments(archive_ev), active_cache) if archive_ev else None


def _is_manual_ufc_cir_engine(bout_id):
    """Return True if bout_id is tracked by a manually ingested (non-ESPN UFC) engine."""
    engine = cir_registry.get_engine(str(bout_id))
    return engine is not None and getattr(engine, '_cir_source', None) != 'espn_ufc'


def _attach_event_status_to_bout(bout, event_status):
    if not isinstance(bout, dict):
        return None
    if event_status and not bout.get('status'):
        bout_copy = dict(bout)
        bout_copy['status'] = event_status
        return bout_copy
    return bout


def _safe_stat_int(stat_map, key):
    raw = stat_map.get(key)
    if raw is None or raw == '':
        return None
    try:
        return int(round(float(raw)))
    except (TypeError, ValueError):
        return None


def _sum_optional_ints(*values):
    nums = [v for v in values if v is not None]
    return sum(nums) if nums else None


def _parse_espn_core_fight_stats(payload):
    """Parse ESPN Core API UFC competitor statistics JSON into normalized fight stats."""
    if not isinstance(payload, dict):
        return None
    splits = payload.get('splits') or {}
    categories = splits.get('categories') or []
    raw_stats = []
    for cat in categories:
        if isinstance(cat, dict):
            raw_stats.extend(cat.get('stats') or [])
    if not raw_stats:
        return None

    val_map = {}
    disp_map = {}
    for s in raw_stats:
        if not isinstance(s, dict):
            continue
        name = s.get('name')
        if not name:
            continue
        if s.get('value') is not None:
            val_map[name] = s.get('value')
        elif s.get('displayValue') is not None:
            val_map[name] = s.get('displayValue')
        if s.get('displayValue') is not None:
            disp_map[name] = str(s.get('displayValue'))

    dist_head_l = _safe_stat_int(val_map, 'sigDistanceHeadStrikesLanded')
    dist_head_a = _safe_stat_int(val_map, 'sigDistanceHeadStrikesAttempted')
    dist_body_l = _safe_stat_int(val_map, 'sigDistanceBodyStrikesLanded')
    dist_body_a = _safe_stat_int(val_map, 'sigDistanceBodyStrikesAttempted')
    dist_leg_l = _safe_stat_int(val_map, 'sigDistanceLegStrikesLanded')
    dist_leg_a = _safe_stat_int(val_map, 'sigDistanceLegStrikesAttempted')

    clinch_head_l = _safe_stat_int(val_map, 'sigClinchHeadStrikesLanded')
    clinch_head_a = _safe_stat_int(val_map, 'sigClinchHeadStrikesAttempted')
    clinch_body_l = _safe_stat_int(val_map, 'sigClinchBodyStrikesLanded')
    clinch_body_a = _safe_stat_int(val_map, 'sigClinchBodyStrikesAttempted')
    clinch_leg_l = _safe_stat_int(val_map, 'sigClinchLegStrikesLanded')
    clinch_leg_a = _safe_stat_int(val_map, 'sigClinchLegStrikesAttempted')

    ground_head_l = _safe_stat_int(val_map, 'sigGroundHeadStrikesLanded')
    ground_head_a = _safe_stat_int(val_map, 'sigGroundHeadStrikesAttempted')
    ground_body_l = _safe_stat_int(val_map, 'sigGroundBodyStrikesLanded')
    ground_body_a = _safe_stat_int(val_map, 'sigGroundBodyStrikesAttempted')
    ground_leg_l = _safe_stat_int(val_map, 'sigGroundLegStrikesLanded')
    ground_leg_a = _safe_stat_int(val_map, 'sigGroundLegStrikesAttempted')

    td_acc_raw = val_map.get('takedownAccuracy')
    td_acc = None
    if td_acc_raw is not None and td_acc_raw != '':
        try:
            td_acc = round(float(td_acc_raw) * (100.0 if float(td_acc_raw) <= 1.0 else 1.0), 1)
        except (TypeError, ValueError):
            td_acc = None

    parsed = {
        'knockdowns': _safe_stat_int(val_map, 'knockDowns'),
        'sigStrikesLanded': _safe_stat_int(val_map, 'sigStrikesLanded'),
        'sigStrikesAttempted': _safe_stat_int(val_map, 'sigStrikesAttempted'),
        'totalStrikesLanded': _safe_stat_int(val_map, 'totalStrikesLanded'),
        'totalStrikesAttempted': _safe_stat_int(val_map, 'totalStrikesAttempted'),
        'takedownsLanded': _safe_stat_int(val_map, 'takedownsLanded'),
        'takedownsAttempted': _safe_stat_int(val_map, 'takedownsAttempted'),
        'takedownAccuracy': td_acc,
        'submissions': _safe_stat_int(val_map, 'submissions'),
        'reversals': _safe_stat_int(val_map, 'reversals'),
        'controlTime': disp_map.get('timeInControl') or None,
        'headStrikesLanded': _sum_optional_ints(dist_head_l, clinch_head_l, ground_head_l),
        'headStrikesAttempted': _sum_optional_ints(dist_head_a, clinch_head_a, ground_head_a),
        'bodyStrikesLanded': _sum_optional_ints(dist_body_l, clinch_body_l, ground_body_l),
        'bodyStrikesAttempted': _sum_optional_ints(dist_body_a, clinch_body_a, ground_body_a),
        'legStrikesLanded': _sum_optional_ints(dist_leg_l, clinch_leg_l, ground_leg_l),
        'legStrikesAttempted': _sum_optional_ints(dist_leg_a, clinch_leg_a, ground_leg_a),
        'distanceStrikesLanded': _sum_optional_ints(dist_head_l, dist_body_l, dist_leg_l),
        'distanceStrikesAttempted': _sum_optional_ints(dist_head_a, dist_body_a, dist_leg_a),
        'clinchStrikesLanded': _sum_optional_ints(clinch_head_l, clinch_body_l, clinch_leg_l),
        'clinchStrikesAttempted': _sum_optional_ints(clinch_head_a, clinch_body_a, clinch_leg_a),
        'groundStrikesLanded': _sum_optional_ints(ground_head_l, ground_body_l, ground_leg_l),
        'groundStrikesAttempted': _sum_optional_ints(ground_head_a, ground_body_a, ground_leg_a),
    }

    has_any_value = any(v is not None for v in parsed.values())
    return parsed if has_any_value else None


def _fetch_espn_bout_competitor_stats(event_id, bout_id, fighter_id):
    """Fetch per-fight statistics for one competitor from ESPN Core API."""
    eid = str(event_id or '').strip()
    bid = str(bout_id or '').strip()
    fid = str(fighter_id or '').strip()
    if not (eid.isdigit() and bid.isdigit() and fid.isdigit()):
        return None
    url = f"{UFC_CORE_BASE}/events/{eid}/competitions/{bid}/competitors/{fid}/statistics"
    try:
        resp = session.get(url, timeout=8)
        status_code = getattr(resp, 'status_code', 200)
        if status_code and status_code >= 400:
            return None
        return _parse_espn_core_fight_stats(resp.json())
    except Exception:
        return None


def _find_ufc_bout_with_event(bout_id, cache_store=None):
    """Locate UFC bout plus its parent event_id and event_status."""
    bid = str(bout_id)

    def _scan_events(events_list):
        if not isinstance(events_list, list):
            return None
        for ev in events_list:
            if not isinstance(ev, dict):
                continue
            ev_id = str(ev.get('id') or '')
            ev_status = ev.get('status')
            for key in ('bouts', 'fightCard', 'mainCard', 'prelims'):
                bouts = ev.get(key)
                if not isinstance(bouts, list):
                    continue
                for bout in bouts:
                    if isinstance(bout, dict) and str(bout.get('id', '')) == bid:
                        return bout, str(bout.get('eventId') or ev_id), ev_status
        return None

    if cache_store is not None:
        for cache_key in ('ufc:calendar_events', 'ufc:events'):
            found = _scan_events(cache_store.get(cache_key))
            if found is not None:
                return found

    found = _scan_events(EVENTS)
    if found is not None:
        return found

    archive_fight = FIGHTS_BY_ID.get(bid)
    if isinstance(archive_fight, dict):
        return archive_fight, str(archive_fight.get('event_id') or ''), 'COMPLETED'

    return None, '', ''


def compute_ufc_bout_stats(
    bout_id,
    event_id=None,
    f1_id=None,
    f2_id=None,
    f1_name=None,
    f2_name=None,
    cache_store=None,
):
    """Fetch and cache normalized head-to-head fight statistics for a UFC bout."""
    bid = str(bout_id or '').strip()
    active_cache = cache_store if cache_store is not None else _default_cache

    bout, found_eid, ev_status = _find_ufc_bout_with_event(bid, active_cache)
    eid = str(event_id or found_eid or '').strip()

    b_f1 = (bout or {}).get('fighter1') or {}
    b_f2 = (bout or {}).get('fighter2') or {}
    r_f1_id = str(f1_id or b_f1.get('id') or '').strip()
    r_f2_id = str(f2_id or b_f2.get('id') or '').strip()
    r_f1_name = str(f1_name or b_f1.get('name') or '').strip()
    r_f2_name = str(f2_name or b_f2.get('name') or '').strip()

    cache_key = f"ufc:bout_stats_v1_{eid or 'na'}_{bid}"
    if active_cache is not None:
        cached = active_cache.get(cache_key)
        if cached is not None:
            return cached

    f1_stats = None
    f2_stats = None
    if eid.isdigit() and bid.isdigit() and (r_f1_id.isdigit() or r_f2_id.isdigit()):
        with ThreadPoolExecutor(max_workers=2) as executor:
            fut1 = executor.submit(_fetch_espn_bout_competitor_stats, eid, bid, r_f1_id) if r_f1_id.isdigit() else None
            fut2 = executor.submit(_fetch_espn_bout_competitor_stats, eid, bid, r_f2_id) if r_f2_id.isdigit() else None
            f1_stats = fut1.result() if fut1 is not None else None
            f2_stats = fut2.result() if fut2 is not None else None

    available = bool(f1_stats or f2_stats)
    result = {
        'boutId': bid,
        'eventId': eid,
        'available': available,
        'source': 'espn_core' if available else None,
        'fighter1': {'id': r_f1_id, 'name': r_f1_name, 'stats': f1_stats},
        'fighter2': {'id': r_f2_id, 'name': r_f2_name, 'stats': f2_stats},
    }

    if active_cache is not None:
        is_final = str(ev_status or '').upper() in ('COMPLETED', 'FINAL') or _is_ufc_bout_final(bout)
        ttl = 3600 if (available and is_final) else 30
        swr_ttl = 86400 if (available and is_final) else 120
        active_cache.set(cache_key, result, ttl=ttl, swr_ttl=swr_ttl)

    return result


def _find_ufc_bout_data(bout_id, cache_store=None):
    """Locate UFC bout metadata across cached scoreboard events, archive EVENTS, and FIGHTS."""
    bid = str(bout_id)
    event_fallback = None

    def _scan_event_list(events_list):
        nonlocal event_fallback
        if not isinstance(events_list, list):
            return None
        for ev in events_list:
            if not isinstance(ev, dict):
                continue
            ev_status = ev.get('status')
            bouts = ev.get('bouts') or ev.get('fightCard') or []
            if not isinstance(bouts, list):
                continue
            for bout in bouts:
                if isinstance(bout, dict) and str(bout.get('id', '')) == bid:
                    return _attach_event_status_to_bout(bout, ev_status)
            if event_fallback is None and str(ev.get('id', '')) == bid and bouts:
                event_fallback = _attach_event_status_to_bout(bouts[0], ev_status)
        return None

    if cache_store is not None:
        for cache_key in ('ufc:calendar_events', 'ufc:events'):
            found = _scan_event_list(cache_store.get(cache_key))
            if found is not None:
                return found
        cached_event = cache_store.get(f'ufc:event_{bid}')
        if isinstance(cached_event, dict):
            bouts = cached_event.get('bouts') or cached_event.get('fightCard') or []
            if bouts and event_fallback is None:
                event_fallback = _attach_event_status_to_bout(bouts[0], cached_event.get('status'))

    found = _scan_event_list(EVENTS)
    if found is not None:
        return found

    archive_ev = EVENTS_BY_ID.get(bid)
    if isinstance(archive_ev, dict):
        bouts = archive_ev.get('bouts') or archive_ev.get('fightCard') or []
        if bouts and event_fallback is None:
            event_fallback = _attach_event_status_to_bout(bouts[0], archive_ev.get('status'))

    if event_fallback is not None:
        return event_fallback

    archive_fight = FIGHTS_BY_ID.get(bid)
    if isinstance(archive_fight, dict):
        return _attach_event_status_to_bout(archive_fight, 'COMPLETED')

    return None


def _is_ufc_bout_final(bout_data):
    """Return True when a UFC bout has a winner or COMPLETED/FINAL status."""
    if not isinstance(bout_data, dict):
        return False
    f1 = bout_data.get('fighter1') or bout_data.get('red_corner') or {}
    f2 = bout_data.get('fighter2') or bout_data.get('blue_corner') or {}
    fighters_list = bout_data.get('fighters') or []
    has_winner = bool(
        (isinstance(f1, dict) and f1.get('winner'))
        or (isinstance(f2, dict) and f2.get('winner'))
        or any(isinstance(f, dict) and f.get('winner') for f in fighters_list)
    )
    if has_winner:
        return True
    status_val = str(bout_data.get('status') or '').strip().upper()
    return status_val in ('COMPLETED', 'FINAL')


def compute_ufc_cir_snapshot(bout_id, cache, bout_data=None):
    """Compute or retrieve a CIR RATING_SNAPSHOT for a UFC bout."""
    if not isinstance(bout_id, str) or not bout_id.strip():
        raise ValueError("bout_id must be a non-empty string")
    bout_id = bout_id.strip()

    final_cache_key = f'ufc:cir_final_v1_{bout_id}'
    if cache is not None:
        cached_final = cache.get(final_cache_key)
        if cached_final is not None:
            return cached_final

    live_cache_key = f'ufc:cir_live_v1_{bout_id}'

    if bout_data is None:
        if cache is not None:
            fresh_live = _get_fresh_cached(cache, live_cache_key)
            if fresh_live is not None:
                return fresh_live

        if _is_manual_ufc_cir_engine(bout_id):
            manual_snapshot = cir_registry.get_snapshot(bout_id)
            if manual_snapshot is not None:
                return manual_snapshot

        bout_data = _find_ufc_bout_data(bout_id, cache)
        if bout_data is None:
            stale_live = cache.get(live_cache_key) if cache is not None else None
            if stale_live is not None:
                return stale_live
            return None

    if not isinstance(bout_data, dict):
        raise ValueError(f"Invalid UFC bout data for {bout_id}")

    prev_snapshot = cache.get(live_cache_key) if cache is not None else None
    if prev_snapshot is None and not _is_manual_ufc_cir_engine(bout_id):
        existing_engine = cir_registry.get_engine(bout_id)
        if existing_engine is not None:
            prev_snapshot = existing_engine.get_snapshot()

    snapshot = hydrate_ufc_bout_from_data(bout_id, bout_data, registry=cir_registry)

    engine = cir_registry.get_engine(bout_id)
    if engine is not None:
        engine._cir_source = 'espn_ufc'

    _apply_cir_snapshot_deltas(prev_snapshot, snapshot)

    if _is_ufc_bout_final(bout_data):
        if cache is not None:
            cache.set(final_cache_key, snapshot, ttl=3600, swr_ttl=86400)
            cir_registry.evict_match(bout_id)
    elif cache is not None:
        cache.set(live_cache_key, snapshot, ttl=15, swr_ttl=120)

    return snapshot


def _enrich_ufc_event_cir(event_obj, cache_store=None):
    """Attach optional CIR rating fields to bouts that have fighter stats or winners."""
    if not isinstance(event_obj, dict):
        return event_obj
    try:
        ev_copy = dict(event_obj)
        ev_status = ev_copy.get('status')
        raw_bouts = ev_copy.get('bouts') or ev_copy.get('fightCard') or []
        if not isinstance(raw_bouts, list) or not raw_bouts:
            return event_obj

        enriched_bouts = []
        for idx, bout in enumerate(raw_bouts):
            if not isinstance(bout, dict):
                enriched_bouts.append(bout)
                continue
            f1 = bout.get('fighter1') or {}
            f2 = bout.get('fighter2') or {}
            has_signal = bool(
                (isinstance(f1, dict) and (f1.get('stats') or f1.get('winner')))
                or (isinstance(f2, dict) and (f2.get('stats') or f2.get('winner')))
                or bout.get('stats')
                or bout.get('events')
                or bout.get('plays')
            )
            bout_id = str(bout.get('id') or f"{ev_copy.get('id', 'ev')}-bout-{idx}")
            if not has_signal or not bout_id:
                enriched_bouts.append(bout)
                continue

            bout_payload = _attach_event_status_to_bout(bout, ev_status)
            snap = compute_ufc_cir_snapshot(bout_id, cache_store, bout_data=bout_payload)
            players = snap.get('players') if isinstance(snap, dict) else None
            if not players:
                enriched_bouts.append(bout)
                continue

            bout_copy = dict(bout)
            for corner_key, fallback_suffix in (('fighter1', 'red'), ('fighter2', 'blue')):
                corner = bout_copy.get(corner_key)
                if not isinstance(corner, dict):
                    continue
                fid = str(corner.get('id') or f"{bout_id}:{fallback_suffix}")
                p_cir = players.get(fid)
                if p_cir:
                    corner_copy = dict(corner)
                    corner_copy['cirRating'] = p_cir['rating']
                    corner_copy['ratingDelta'] = p_cir.get('delta', 0.0)
                    corner_copy['zScore'] = p_cir.get('z_score', 0.0)
                    corner_copy['isProvisional'] = p_cir.get('is_provisional', True)
                    corner_copy['hasParticipated'] = p_cir.get('has_participated', False)
                    corner_copy['breakdown'] = p_cir.get('breakdown', {'positive': [], 'negative': []})
                    bout_copy[corner_key] = corner_copy
            enriched_bouts.append(bout_copy)

        main_card, prelims, prelims_announced = _split_card_segments(enriched_bouts)
        ev_copy['bouts'] = enriched_bouts
        ev_copy['fightCard'] = enriched_bouts
        ev_copy['mainCard'] = main_card
        ev_copy['prelims'] = prelims
        ev_copy['prelimsAnnounced'] = prelims_announced
        return ev_copy
    except Exception as cir_err:
        print(f"[CIR-UFC] Notice: event CIR enrichment failed: {cir_err}")
        return event_obj


UFC_COM_RANKINGS_URL = "https://www.ufc.com/rankings"
UFC_COM_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
}

UFC_COM_DIVISION_MAP = {
    "men's pound-for-pound top rank": "Men's Pound for Pound",
    "men's pound-for-pound": "Men's Pound for Pound",
    "men's pound for pound": "Men's Pound for Pound",
    "women's pound-for-pound top rank": "Women's Pound for Pound",
    "women's pound-for-pound": "Women's Pound for Pound",
    "women's pound for pound": "Women's Pound for Pound",
    "flyweight": "Flyweight",
    "bantamweight": "Bantamweight",
    "featherweight": "Featherweight",
    "lightweight": "Lightweight",
    "welterweight": "Welterweight",
    "middleweight": "Middleweight",
    "light heavyweight": "Light Heavyweight",
    "heavyweight": "Heavyweight",
    "women's strawweight": "Women's Strawweight",
    "women's flyweight": "Women's Flyweight",
    "women's bantamweight": "Women's Bantamweight",
    "women's featherweight": "Women's Featherweight",
}

UFC_RANKINGS_META_TEMPLATE = {
    "sourceUrl": UFC_COM_RANKINGS_URL,
    "men": {
        "p4pKey": "Men's Pound for Pound",
        "weightClasses": [
            {"key": "Flyweight", "label": "Flyweight", "weightLimit": "125 lbs"},
            {"key": "Bantamweight", "label": "Bantamweight", "weightLimit": "135 lbs"},
            {"key": "Featherweight", "label": "Featherweight", "weightLimit": "145 lbs"},
            {"key": "Lightweight", "label": "Lightweight", "weightLimit": "155 lbs"},
            {"key": "Welterweight", "label": "Welterweight", "weightLimit": "170 lbs"},
            {"key": "Middleweight", "label": "Middleweight", "weightLimit": "185 lbs"},
            {"key": "Light Heavyweight", "label": "Light Heavyweight", "weightLimit": "205 lbs"},
            {"key": "Heavyweight", "label": "Heavyweight", "weightLimit": "265 lbs"},
        ],
    },
    "women": {
        "p4pKey": "Women's Pound for Pound",
        "weightClasses": [
            {"key": "Women's Strawweight", "label": "Strawweight", "weightLimit": "115 lbs"},
            {"key": "Women's Flyweight", "label": "Flyweight", "weightLimit": "125 lbs"},
            {"key": "Women's Bantamweight", "label": "Bantamweight", "weightLimit": "135 lbs"},
        ],
    },
}


def _clean_html_text(fragment):
    """Strip HTML tags, unescape HTML entities, and collapse whitespace."""
    if not fragment:
        return ""
    text = re.sub(r'<[^>]+>', ' ', fragment)
    text = html.unescape(text)
    text = text.replace('\u2019', "'").replace('\u2018', "'")
    return re.sub(r'\s+', ' ', text).strip()


def _extract_athlete_link(href):
    """Return (slug, full ufc.com URL) from an athlete href."""
    if not href:
        return "", ""
    clean_href = html.unescape(href.strip())
    ufc_url = f"https://www.ufc.com{clean_href}" if clean_href.startswith('/') else clean_href
    slug = ""
    if '/athlete/' in clean_href:
        slug = clean_href.split('/athlete/', 1)[1].strip('/').split('?')[0]
    return slug, ufc_url


def _enrich_fighter_entry(entry):
    """Attach local UFC database metadata to a rankings entry when available."""
    name = (entry.get('name') or '').strip()
    if not name:
        return entry
    local = FIGHTERS_BY_NAME.get(name.lower())
    if local:
        entry['fighterId'] = local.get('id', '')
        if not entry.get('record'):
            entry['record'] = local.get('record', '')
        entry['nickname'] = local.get('nickname', '')
        entry['stance'] = local.get('stance', '')
        entry['height'] = local.get('height', '')
        entry['weight'] = local.get('weight', '')
        entry['reach'] = local.get('reach', '')
    return entry


def _parse_ufc_com_rank_change(cell_html):
    """Parse rank-change trend string ('+N', '-N', 'NR', or '-') from a td fragment."""
    if not cell_html:
        return "-"
    if 'athlete-rankings--rank-increase' in cell_html:
        num_m = re.search(r'(\d+)', _clean_html_text(cell_html))
        return f"+{num_m.group(1)}" if num_m else "-"
    if 'athlete-rankings--rank-decrease' in cell_html:
        num_m = re.search(r'(\d+)', _clean_html_text(cell_html))
        return f"-{num_m.group(1)}" if num_m else "-"
    clean = _clean_html_text(cell_html).upper()
    if re.search(r'\bNR\b', clean):
        return "NR"
    return "-"


def _extract_ufc_com_champion(champ_region):
    """Extract champion or P4P top-rank metadata from the .rankings--athlete--champion block."""
    champ_m = re.search(
        r'<div[^>]*class="[^"]*\brankings--athlete--champion\b[^"]*"[^>]*>(.*)',
        champ_region,
        re.DOTALL | re.IGNORECASE,
    )
    if not champ_m:
        return None

    champ_html = re.split(r'<thead\b', champ_m.group(1), maxsplit=1, flags=re.IGNORECASE)[0]

    h4_m = re.search(r'<h4[^>]*>(.*?)</h4>', champ_html, re.DOTALL | re.IGNORECASE)
    h4_text = _clean_html_text(h4_m.group(1)) if h4_m else ""
    is_interim = 'interim' in h4_text.lower()

    h5_m = re.search(r'<h5[^>]*>(.*?)</h5>', champ_html, re.DOTALL | re.IGNORECASE)
    if not h5_m:
        return None

    h5_inner = h5_m.group(1)
    a_m = re.search(r'<a[^>]*href=[\'"]([^\'"]+)[\'"][^>]*>(.*?)</a>', h5_inner, re.DOTALL | re.IGNORECASE)
    if a_m:
        href = a_m.group(1)
        name = _clean_html_text(a_m.group(2))
    else:
        name = _clean_html_text(h5_inner)
        fallback_a = re.search(r'<a[^>]*href=[\'"](/athlete/[^\'"]+)[\'"]', champ_html, re.IGNORECASE)
        href = fallback_a.group(1) if fallback_a else ""

    if not name:
        return None

    slug, ufc_url = _extract_athlete_link(href)

    img_m = re.search(r'<img[^>]*\bsrc=[\'"]([^\'"]+)[\'"]', champ_html, re.DOTALL | re.IGNORECASE)
    if not img_m:
        img_m = re.search(r'<img[^>]*\bdata-src=[\'"]([^\'"]+)[\'"]', champ_html, re.DOTALL | re.IGNORECASE)
    photo_url = html.unescape(img_m.group(1).strip()) if img_m else ""
    if photo_url.startswith('/'):
        photo_url = f"https://www.ufc.com{photo_url}"

    return {
        'name': name,
        'slug': slug,
        'ufcUrl': ufc_url,
        'photoUrl': photo_url,
        'isInterim': is_interim,
    }


def _extract_last_updated(html_text):
    """Extract 'Last updated' text from ufc.com HTML or return current UTC date."""
    m = re.search(
        r'Last\s+updated\s*:?\s*(?:<[^>]+>\s*)*([^<\n\r]{3,80})',
        html_text or "",
        re.IGNORECASE,
    )
    if m:
        cleaned = _clean_html_text(m.group(1)).strip(' :-')
        if cleaned:
            return cleaned
    return datetime.now(timezone.utc).strftime('%Y-%m-%d')


def _parse_ufc_com_rankings(html_text, rankings_by_division):
    """Parse ufc.com/rankings HTML into rankings_by_division; return (parsed_count, last_updated)."""
    chunks = re.split(
        r'<div[^>]*class="[^"]*\bview-grouping\b(?!-)[^"]*"[^>]*>',
        html_text,
        flags=re.IGNORECASE,
    )
    seen_divisions = set()
    parsed_count = 0

    for chunk in chunks[1:]:
        hdr_m = re.search(
            r'<([a-z0-9]+)[^>]*class="[^"]*\bview-grouping-header\b[^"]*"[^>]*>(.*?)</\1>',
            chunk,
            re.DOTALL | re.IGNORECASE,
        )
        if not hdr_m:
            continue

        header_text = _clean_html_text(hdr_m.group(2))
        division_name = UFC_COM_DIVISION_MAP.get(header_text.lower())
        if not division_name or division_name in seen_divisions:
            continue

        champ_region = re.split(r'<tbody\b', chunk, maxsplit=1, flags=re.IGNORECASE)[0]
        champ_info = _extract_ufc_com_champion(champ_region)

        rows = []
        tbody_m = re.search(r'<tbody[^>]*>(.*?)</tbody>', chunk, re.DOTALL | re.IGNORECASE)
        if tbody_m:
            for tr_m in re.finditer(r'<tr[^>]*>(.*?)</tr>', tbody_m.group(1), re.DOTALL | re.IGNORECASE):
                tr_html = tr_m.group(1)

                rank_td = re.search(
                    r'<td[^>]*class="[^"]*\bviews-field-weight-class-rank\b(?!-)[^"]*"[^>]*>(.*?)</td>',
                    tr_html,
                    re.DOTALL | re.IGNORECASE,
                )
                title_td = re.search(
                    r'<td[^>]*class="[^"]*\bviews-field-title\b[^"]*"[^>]*>(.*?)</td>',
                    tr_html,
                    re.DOTALL | re.IGNORECASE,
                )
                if not rank_td or not title_td:
                    continue

                rank_num_m = re.search(r'(\d+)', _clean_html_text(rank_td.group(1)))
                if not rank_num_m:
                    continue
                rank_num = int(rank_num_m.group(1))

                title_html = title_td.group(1)
                a_m = re.search(
                    r'<a[^>]*href=[\'"]([^\'"]+)[\'"][^>]*>(.*?)</a>',
                    title_html,
                    re.DOTALL | re.IGNORECASE,
                )
                if a_m:
                    href = a_m.group(1)
                    name = _clean_html_text(a_m.group(2))
                else:
                    href = ""
                    name = _clean_html_text(title_html)

                if not name:
                    continue

                slug, ufc_url = _extract_athlete_link(href)
                change_td = re.search(
                    r'<td[^>]*class="[^"]*\bviews-field-weight-class-rank-change\b[^"]*"[^>]*>(.*?)</td>',
                    tr_html,
                    re.DOTALL | re.IGNORECASE,
                )
                trend = _parse_ufc_com_rank_change(change_td.group(1) if change_td else "")

                entry = {
                    'rank': rank_num,
                    'name': name,
                    'slug': slug,
                    'ufcUrl': ufc_url,
                    'isChampion': False,
                    'photoUrl': '',
                    'trend': trend,
                }
                _enrich_fighter_entry(entry)
                rows.append(entry)

        is_p4p = division_name in ("Men's Pound for Pound", "Women's Pound for Pound")
        entries = []

        if is_p4p:
            entries = rows
            if champ_info:
                top_row = next((r for r in entries if r['rank'] == 1), None)
                if top_row is None:
                    top_row = next(
                        (r for r in entries if r['name'].lower() == champ_info['name'].lower()),
                        None,
                    )
                if top_row is not None:
                    top_row['isChampion'] = True
                    top_row['isTopRank'] = True
                    if champ_info.get('photoUrl'):
                        top_row['photoUrl'] = champ_info['photoUrl']
                    if not top_row.get('slug') and champ_info.get('slug'):
                        top_row['slug'] = champ_info['slug']
                    if not top_row.get('ufcUrl') and champ_info.get('ufcUrl'):
                        top_row['ufcUrl'] = champ_info['ufcUrl']
                else:
                    top_entry = {
                        'rank': 1,
                        'name': champ_info['name'],
                        'slug': champ_info['slug'],
                        'ufcUrl': champ_info['ufcUrl'],
                        'isChampion': True,
                        'isTopRank': True,
                        'photoUrl': champ_info['photoUrl'],
                        'trend': '-',
                    }
                    _enrich_fighter_entry(top_entry)
                    entries.insert(0, top_entry)
        else:
            if champ_info:
                champ_entry = {
                    'rank': 0,
                    'name': champ_info['name'],
                    'slug': champ_info['slug'],
                    'ufcUrl': champ_info['ufcUrl'],
                    'isChampion': True,
                    'isInterim': champ_info['isInterim'],
                    'photoUrl': champ_info['photoUrl'],
                    'trend': '-',
                }
                _enrich_fighter_entry(champ_entry)
                entries = [champ_entry] + [
                    r for r in rows if r['name'].lower() != champ_entry['name'].lower()
                ]
            else:
                entries = rows

        if entries:
            seen_divisions.add(division_name)
            rankings_by_division[division_name] = entries
            parsed_count += len(entries)

    return parsed_count, _extract_last_updated(html_text)


def _fetch_espn_fallback_rankings(rankings_by_division):
    """Populate rankings_by_division from ESPN MMA rankings API as a fallback."""
    url = f"{UFC_BASE}/rankings"
    d = session.get(url, timeout=10).json()

    # Ordered longest/women's divisions first so shorter names never shadow longer ones
    division_map = [
        ("Women's Pound for Pound", "Women's Pound for Pound"),
        ("Men's Pound for Pound", "Men's Pound for Pound"),
        ("Women's Featherweight", "Women's Featherweight"),
        ("Women's Bantamweight", "Women's Bantamweight"),
        ("Women's Flyweight", "Women's Flyweight"),
        ("Women's Strawweight", "Women's Strawweight"),
        ("Light Heavyweight", "Light Heavyweight"),
        ("Heavyweight", "Heavyweight"),
        ("Middleweight", "Middleweight"),
        ("Welterweight", "Welterweight"),
        ("Lightweight", "Lightweight"),
        ("Featherweight", "Featherweight"),
        ("Bantamweight", "Bantamweight"),
        ("Flyweight", "Flyweight"),
    ]

    for r_group in d.get('rankings', []):
        group_name = r_group.get('name', '')
        matched_div = None
        is_champ_group = 'Champion' in group_name

        for key, target in division_map:
            if key.lower() in group_name.lower():
                matched_div = target
                break

        if not matched_div:
            continue

        for rank_item in r_group.get('ranks', []):
            ath = rank_item.get('athlete', {})
            name = ath.get('displayName')
            if not name:
                continue

            fighter_entry = {
                'rank': 0 if is_champ_group else rank_item.get('current', 1),
                'name': name,
                'record': rank_item.get('recordSummary', ''),
                'isChampion': is_champ_group or rank_item.get('hasAccolade', False),
                'photoUrl': ath.get('headshot', ''),
                'flag': ath.get('flag', ''),
                'age': ath.get('age'),
                'trend': rank_item.get('trend', '-'),
            }
            _enrich_fighter_entry(fighter_entry)

            existing = rankings_by_division.setdefault(matched_div, [])
            if is_champ_group:
                if not any(x['name'] == name for x in existing):
                    existing.insert(0, fighter_entry)
            else:
                if not any(x['name'] == name for x in existing):
                    existing.append(fighter_entry)


def _build_rankings_meta(source, last_updated):
    """Build the _meta payload for UFC rankings responses."""
    return {
        "source": source,
        "sourceUrl": UFC_RANKINGS_META_TEMPLATE["sourceUrl"],
        "lastUpdated": last_updated,
        "men": UFC_RANKINGS_META_TEMPLATE["men"],
        "women": UFC_RANKINGS_META_TEMPLATE["women"],
    }


def compute_ufc_rankings():
    """Fetch live UFC official rankings from ufc.com, falling back to ESPN MMA API."""
    rankings_by_division = {wc: [] for wc in WEIGHT_CLASSES}
    rankings_by_division["Men's Pound for Pound"] = []
    rankings_by_division["Women's Pound for Pound"] = []

    source = "ufc.com"
    last_updated = datetime.now(timezone.utc).strftime('%Y-%m-%d')

    try:
        resp = session.get(UFC_COM_RANKINGS_URL, headers=UFC_COM_HEADERS, timeout=12)
        status_code = getattr(resp, 'status_code', 200)
        if status_code and status_code >= 400:
            raise RuntimeError(f"ufc.com returned HTTP {status_code}")
        parsed_count, last_updated = _parse_ufc_com_rankings(resp.text or "", rankings_by_division)
        if parsed_count == 0:
            raise ValueError("No rankings entries parsed from ufc.com")
    except Exception as e:
        print(f"[UFC] ufc.com rankings fetch/parse error, falling back to ESPN: {e}")
        source = "espn"
        rankings_by_division = {wc: [] for wc in WEIGHT_CLASSES}
        rankings_by_division["Men's Pound for Pound"] = []
        rankings_by_division["Women's Pound for Pound"] = []
        try:
            _fetch_espn_fallback_rankings(rankings_by_division)
        except Exception as espn_err:
            print(f"[UFC] ESPN rankings fetch partial/error: {espn_err}")

    rankings_by_division["_meta"] = _build_rankings_meta(source, last_updated)
    return rankings_by_division


# ---------------------------------------------------------------------------
# ROUTE REGISTRATION
# ---------------------------------------------------------------------------

def _parse_int_arg(raw_value, default, *, min_value=None, max_value=None):
    """Safely parse an integer query parameter without raising ValueError/TypeError."""
    if raw_value is None:
        val = default
    else:
        raw_str = str(raw_value).strip()
        try:
            val = int(raw_str)
        except (TypeError, ValueError):
            val = default
    if min_value is not None:
        val = max(val, min_value)
    if max_value is not None:
        val = min(val, max_value)
    return val


def register_routes(app, cache):
    """
    Register all UFC API routes.
    Mounted under both /api/ufc/... and /api/... for full compatibility with ufc-stats-api.
    """

    # -----------------------------------------------------------------------
    # 1. FIGHTERS ENDPOINTS
    # -----------------------------------------------------------------------

    def handle_list_fighters():
        """List fighters with pagination, filtering, and sorting."""
        limit = _parse_int_arg(request.args.get('limit'), 50, min_value=1, max_value=500)
        offset = _parse_int_arg(request.args.get('offset'), 0, min_value=0)
        search = request.args.get('search', '').strip().lower()
        weight_class = request.args.get('weight_class', request.args.get('division', '')).strip().lower()
        stance = request.args.get('stance', '').strip().lower()
        min_wins_arg = request.args.get('min_wins')
        sort_by = request.args.get('sort_by', '').strip().lower()
        return_format = request.args.get('format', '').strip().lower()

        results = list(FIGHTERS)

        if search:
            results = [f for f in results if search in f.get('name', '').lower() or search in f.get('nickname', '').lower()]

        if weight_class and weight_class != 'all':
            results = [f for f in results if weight_class in f.get('division', '').lower()]

        if stance and stance != 'all':
            results = [f for f in results if stance == f.get('stance', '').lower()]

        if min_wins_arg is not None and min_wins_arg != '':
            try:
                min_w = int(min_wins_arg)
                results = [f for f in results if f.get('wins', 0) >= min_w]
            except ValueError:
                pass

        if sort_by:
            reverse = True
            if sort_by == 'losses':
                reverse = True

            def _sort_key(item):
                val = item.get(sort_by)
                if val is None or val == '':
                    return (1, 0.0, '')
                if isinstance(val, (int, float)):
                    return (0, float(val), '')
                try:
                    return (0, float(val), '')
                except (TypeError, ValueError):
                    return (0, 0.0, str(val).lower())

            results = sorted(results, key=_sort_key, reverse=reverse)

        total = len(results)
        paginated = results[offset:offset + limit]

        # Return flat array if explicitly requested or if called without pagination by legacy frontend
        if return_format == 'array':
            return jsonify(paginated)

        return jsonify({
            'total': total,
            'limit': limit,
            'offset': offset,
            'data': paginated
        })

    app.add_url_rule('/api/ufc/fighters', 'ufc_fighters_list', handle_list_fighters, methods=['GET'])
    app.add_url_rule('/api/fighters', 'fighters_list', handle_list_fighters, methods=['GET'])

    def handle_compare_fighters():
        """Compare two fighters head-to-head with calculated advantages."""
        f1_id = request.args.get('fighter1', '').strip()
        f2_id = request.args.get('fighter2', '').strip()

        if not f1_id or not f2_id:
            return jsonify({'error': 'Parameters fighter1 and fighter2 are required'}), 400

        # Lookup by ID or name
        f1 = FIGHTERS_BY_ID.get(f1_id) or FIGHTERS_BY_NAME.get(f1_id.lower())
        f2 = FIGHTERS_BY_ID.get(f2_id) or FIGHTERS_BY_NAME.get(f2_id.lower())

        if not f1:
            return jsonify({'error': f"Fighter '{f1_id}' not found"}), 404
        if not f2:
            return jsonify({'error': f"Fighter '{f2_id}' not found"}), 404

        def safe_num(d, key, default=0.0):
            val = d.get(key)
            if val is None or val == '':
                return default
            try:
                return float(val)
            except (TypeError, ValueError):
                return default

        comparison = {
            'fighter1': {
                'id': f1.get('id'),
                'name': f1.get('name'),
                'record': f1.get('record'),
                'division': f1.get('division'),
                'height': f1.get('height'),
                'weight': f1.get('weight'),
                'reach': f1.get('reach'),
                'stance': f1.get('stance'),
            },
            'fighter2': {
                'id': f2.get('id'),
                'name': f2.get('name'),
                'record': f2.get('record'),
                'division': f2.get('division'),
                'height': f2.get('height'),
                'weight': f2.get('weight'),
                'reach': f2.get('reach'),
                'stance': f2.get('stance'),
            },
            'stats_comparison': {
                'slpm': {'fighter1': safe_num(f1, 'slpm'), 'fighter2': safe_num(f2, 'slpm')},
                'str_acc': {'fighter1': safe_num(f1, 'str_acc'), 'fighter2': safe_num(f2, 'str_acc')},
                'sapm': {'fighter1': safe_num(f1, 'sapm'), 'fighter2': safe_num(f2, 'sapm')},
                'str_def': {'fighter1': safe_num(f1, 'str_def'), 'fighter2': safe_num(f2, 'str_def')},
                'td_avg': {'fighter1': safe_num(f1, 'td_avg'), 'fighter2': safe_num(f2, 'td_avg')},
                'td_acc': {'fighter1': safe_num(f1, 'td_acc'), 'fighter2': safe_num(f2, 'td_acc')},
                'td_def': {'fighter1': safe_num(f1, 'td_def'), 'fighter2': safe_num(f2, 'td_def')},
                'sub_avg': {'fighter1': safe_num(f1, 'sub_avg'), 'fighter2': safe_num(f2, 'sub_avg')},
            },
            'advantages': {
                'fighter1': [],
                'fighter2': []
            }
        }

        stats_to_compare = [
            ('slpm', 'Strikes Landed/Min', True),
            ('str_acc', 'Strike Accuracy', True),
            ('sapm', 'Strikes Absorbed/Min (Defense)', False),
            ('str_def', 'Strike Defense', True),
            ('td_avg', 'Takedown Avg', True),
            ('td_acc', 'Takedown Accuracy', True),
            ('td_def', 'Takedown Defense', True),
            ('sub_avg', 'Submission Avg', True),
        ]

        for stat, label, higher_is_better in stats_to_compare:
            v1 = safe_num(f1, stat)
            v2 = safe_num(f2, stat)
            if v1 and v2:
                if higher_is_better:
                    if v1 > v2:
                        comparison['advantages']['fighter1'].append(label)
                    elif v2 > v1:
                        comparison['advantages']['fighter2'].append(label)
                else:
                    if v1 < v2:
                        comparison['advantages']['fighter1'].append(label)
                    elif v2 < v1:
                        comparison['advantages']['fighter2'].append(label)

        return jsonify(comparison)

    app.add_url_rule('/api/ufc/fighters/compare', 'ufc_fighters_compare', handle_compare_fighters, methods=['GET'])
    app.add_url_rule('/api/fighters/compare', 'fighters_compare', handle_compare_fighters, methods=['GET'])

    def handle_get_fighter(fighter_id):
        """Get detailed fighter info including bio and fight history."""
        fighter = FIGHTERS_BY_ID.get(fighter_id) or FIGHTERS_BY_NAME.get(fighter_id.lower())
        if not fighter:
            return jsonify({'error': 'Fighter not found'}), 404

        fighter_data = dict(fighter)
        if not fighter_data.get('fights'):
            name_key = fighter_data.get('name', '').strip().lower()
            raw_fights = FIGHTS_BY_FIGHTER_NAME.get(name_key, [])
            history = []
            for rf in raw_fights:
                rf1 = rf.get('fighter1', {})
                rf2 = rf.get('fighter2', {})
                is_f1 = rf1.get('name', '').strip().lower() == name_key
                me = rf1 if is_f1 else rf2
                opp = rf2 if is_f1 else rf1
                won = bool(me.get('winner'))
                lost = bool(opp.get('winner'))
                is_final = rf.get('method') == 'Final' or rf.get('round', 0) > 0
                if won:
                    res = 'WIN'
                elif lost:
                    res = 'LOSS'
                elif is_final:
                    res = 'DRAW'
                else:
                    res = 'UPCOMING'
                history.append({
                    'id': rf.get('id'),
                    'result': res,
                    'opponent': opp.get('name', 'Opponent'),
                    'opponent_id': opp.get('id'),
                    'event': rf.get('event_name', 'UFC Event'),
                    'event_id': rf.get('event_id'),
                    'date': rf.get('date', ''),
                    'method': rf.get('method') or 'Decision',
                    'round': rf.get('round', 0),
                    'time': rf.get('time', ''),
                })
            history.sort(key=lambda x: x.get('date', ''), reverse=True)
            fighter_data['fights'] = history

        return jsonify(fighter_data)

    app.add_url_rule('/api/ufc/fighters/<fighter_id>', 'ufc_get_fighter', handle_get_fighter, methods=['GET'])
    app.add_url_rule('/api/fighters/<fighter_id>', 'get_fighter', handle_get_fighter, methods=['GET'])

    def handle_get_fighter_stats(fighter_id):
        """Get structured career statistics for a fighter."""
        fighter = FIGHTERS_BY_ID.get(fighter_id) or FIGHTERS_BY_NAME.get(fighter_id.lower())
        if not fighter:
            return jsonify({'error': 'Fighter not found'}), 404

        return jsonify({
            'id': fighter.get('id'),
            'name': fighter.get('name'),
            'record': {
                'wins': fighter.get('wins', 0),
                'losses': fighter.get('losses', 0),
                'draws': fighter.get('draws', 0),
                'total_fights': fighter.get('wins', 0) + fighter.get('losses', 0) + fighter.get('draws', 0)
            },
            'striking': {
                'slpm': fighter.get('slpm'),
                'str_acc': fighter.get('str_acc'),
                'sapm': fighter.get('sapm'),
                'str_def': fighter.get('str_def')
            },
            'grappling': {
                'td_avg': fighter.get('td_avg'),
                'td_acc': fighter.get('td_acc'),
                'td_def': fighter.get('td_def'),
                'sub_avg': fighter.get('sub_avg')
            },
            'physical': {
                'height': fighter.get('height'),
                'weight': fighter.get('weight'),
                'reach': fighter.get('reach'),
                'stance': fighter.get('stance')
            }
        })

    app.add_url_rule('/api/ufc/fighters/<fighter_id>/stats', 'ufc_get_fighter_stats', handle_get_fighter_stats, methods=['GET'])
    app.add_url_rule('/api/fighters/<fighter_id>/stats', 'get_fighter_stats', handle_get_fighter_stats, methods=['GET'])

    # -----------------------------------------------------------------------
    # 2. EVENTS ENDPOINTS
    # -----------------------------------------------------------------------

    def handle_list_events():
        """List events with optional search, pagination, and status filters."""
        try:
            events_list = cache.get_with_swr('ufc:events', compute_ufc_events, ttl=60, swr_ttl=600)
        except Exception as e:
            print("ERROR ufc events:", e)
            # An unfiltered live-scoreboard request (no query params) should
            # return a safe empty list when ESPN is unavailable — this is the
            # contract that callers and the failure-handling tests rely on.
            # Filtered/paginated requests fall through to the archive merge.
            if not request.args:
                return jsonify([])
            events_list = []

        limit_arg = request.args.get('limit')
        offset_arg = request.args.get('offset')
        search = request.args.get('search', '').strip().lower()
        status_filter = request.args.get('status', '').strip().upper()
        year = request.args.get('year', '').strip()
        return_format = request.args.get('format', '').strip().lower()

        # Always merge live/scoreboard events with historical archive
        merged = {str(e['id']): e for e in EVENTS}
        for le in (events_list or []):
            merged[str(le['id'])] = le
        results = sorted(merged.values(), key=lambda x: x.get('date', ''), reverse=True)

        if search:
            results = [e for e in results if search in e.get('name', '').lower() or search in e.get('venue', '').lower()]

        if status_filter and status_filter != 'ALL':
            results = [e for e in results if e.get('status', '').upper() == status_filter]

        if year:
            results = [e for e in results if e.get('date', '').startswith(year)]

        total = len(results)

        # If pagination was specifically requested
        if limit_arg is not None or offset_arg is not None:
            limit = _parse_int_arg(limit_arg, 50, min_value=1, max_value=200)
            offset = _parse_int_arg(offset_arg, 0, min_value=0)
            paginated = results[offset:offset + limit]

            if return_format == 'array':
                return jsonify(paginated)

            return jsonify({
                'total': total,
                'limit': limit,
                'offset': offset,
                'data': paginated
            })

        # By default, return the full list of merged events as an array
        return jsonify(results)

    app.add_url_rule('/api/ufc/events', 'ufc_events_list', handle_list_events, methods=['GET'])
    app.add_url_rule('/api/events', 'events_list', handle_list_events, methods=['GET'])

    def handle_get_event(event_id):
        """Get detailed information for a specific event with fight card."""
        cache_key = f'ufc:event_{event_id}'
        cached = cache.get(cache_key)
        today_str = datetime.now(timezone.utc).strftime('%Y-%m-%d')
        if cached is not None:
            is_stale = cached.get('status') == 'UPCOMING' and (cached.get('date') or '')[:10] < today_str
            if not is_stale:
                return jsonify(cached)

        event = compute_ufc_event_detail(event_id, cache_store=cache)
        if event:
            cache.set(cache_key, event, ttl=120, swr_ttl=3600)
            return jsonify(event)
        return jsonify({'error': 'Event not found'}), 404

    app.add_url_rule('/api/ufc/events/<event_id>', 'ufc_get_event', handle_get_event, methods=['GET'])
    app.add_url_rule('/api/events/<event_id>', 'get_event', handle_get_event, methods=['GET'])

    def handle_ufc_calendar():
        """Return UFC events calendar spanning 6 months back and 18 months ahead."""
        try:
            live_events = cache.get_with_swr('ufc:calendar_events', compute_ufc_calendar_events, ttl=120, swr_ttl=900)
        except Exception as e:
            print("ERROR ufc calendar:", e)
            live_events = []

        merged = {str(e['id']): dict(e) for e in EVENTS if e.get('id')}
        for le in (live_events or []):
            merged[str(le['id'])] = le

        now = datetime.now(timezone.utc)
        min_date = (now - timedelta(days=183)).strftime('%Y-%m-%d')
        max_date = (now + timedelta(days=540)).strftime('%Y-%m-%d')
        cutoff_date = (now - timedelta(hours=18)).strftime('%Y-%m-%d')

        filtered = []
        for ev in merged.values():
            ev_date = (ev.get('date') or '')[:10]
            if not (min_date <= ev_date <= max_date):
                continue
            segmented = _ensure_card_segments(ev)
            # Strip duplicate `bouts`/`fightCard` copies from the calendar response (~66% smaller payload).
            slim_ev = {
                k: v for k, v in segmented.items()
                if k not in ('bouts', 'fightCard')
            }
            filtered.append(slim_ev)

        filtered.sort(key=lambda e: (e.get('date', ''), e.get('isoDate', '')))

        live_ids = [e.get('id') for e in filtered if e.get('status') == 'LIVE']
        upcoming_ids = [
            e.get('id') for e in filtered
            if e.get('status') == 'UPCOMING' and (e.get('date') or '')[:10] >= cutoff_date
        ]
        completed_ids = [
            e.get('id') for e in filtered
            if e.get('status') == 'COMPLETED'
            or (e.get('status') not in ('CANCELED', 'POSTPONED', 'LIVE') and (e.get('date') or '')[:10] < cutoff_date)
        ]
        default_id = (
            live_ids[0] if live_ids
            else upcoming_ids[0] if upcoming_ids
            else completed_ids[-1] if completed_ids
            else None
        )

        return jsonify({
            'defaultEventId': default_id,
            'pastMonths': 6,
            'events': filtered,
        })

    app.add_url_rule('/api/ufc/calendar', 'ufc_calendar', handle_ufc_calendar, methods=['GET'])

    def _fetch_compact_espn_athlete(espn_id):
        """Fetch ESPN athlete JSON and return only the fields needed for matchup profiles."""
        ath_url = f"https://site.web.api.espn.com/apis/common/v3/sports/mma/ufc/athletes/{espn_id}"
        raw = session.get(ath_url, timeout=6).json()
        raw = raw if isinstance(raw, dict) else {}
        ath = raw.get('athlete', raw) if isinstance(raw.get('athlete'), dict) else raw
        raw_events = raw.get('events') or ath.get('events') or []
        events_map = raw.get('eventsMap') or ath.get('eventsMap') or {}
        if isinstance(raw_events, dict):
            iter_events = list(raw_events.values())
        else:
            iter_events = [events_map.get(str(e), e) if not isinstance(e, dict) else e for e in raw_events]
        compact_events = []
        for ev in iter_events:
            if not isinstance(ev, dict):
                continue
            gr = str(ev.get('gameResult', '')).upper()
            if gr not in ('W', 'L', 'D', 'NC'):
                continue
            compact_events.append({
                'eventName': ev.get('eventName') or ev.get('name') or ev.get('event', ''),
                'gameDate': ev.get('gameDate') or ev.get('date') or '',
                'gameResult': gr,
                'opponent': ev.get('opponent') or {},
                'opponentId': ev.get('opponentId', ''),
                'status': ev.get('status') or {},
                'resultText': ev.get('resultText', ''),
                'method': ev.get('method', ''),
                'decision': ev.get('decision', ''),
                'round': ev.get('round', 0),
                'time': ev.get('time', ''),
                'titleFight': bool(ev.get('titleFight') or ev.get('isTitleFight')),
            })
            if len(compact_events) >= 5:
                break
        return {
            'athlete': {
                'displayName': ath.get('displayName', ''),
                'nickname': ath.get('nickname', ''),
                'age': ath.get('age'),
                'displayHeight': ath.get('displayHeight', ''),
                'displayWeight': ath.get('displayWeight', ''),
                'displayReach': ath.get('displayReach', ''),
                'stance': ath.get('stance'),
                'headshot': ath.get('headshot'),
                'flag': ath.get('flag'),
                'citizenship': ath.get('citizenship', ''),
                'statsSummary': ath.get('statsSummary') or raw.get('statsSummary') or {},
            },
            'events': compact_events,
        }

    def _build_fighter_profile(espn_id, name):
        """Build rich fighter profile merging ESPN athlete API with local dataset."""
        espn_id = (espn_id or '').strip()
        name = (name or '').strip()
        ath_data = None
        if espn_id.isdigit():
            try:
                ath_data = cache.get_with_swr(
                    f"ufc:espn_ath_slim:{espn_id}",
                    lambda: _fetch_compact_espn_athlete(espn_id),
                    ttl=1800,
                    swr_ttl=86400,
                )
            except Exception:
                ath_data = None

        ath_data = ath_data if isinstance(ath_data, dict) else {}
        ath = ath_data.get('athlete', ath_data) if isinstance(ath_data.get('athlete'), dict) else ath_data

        espn_name = ath.get('displayName', '')
        resolved_name = espn_name or name
        local = (
            FIGHTERS_BY_NAME.get(resolved_name.lower())
            or (FIGHTERS_BY_NAME.get(name.lower()) if name else None)
            or (FIGHTERS_BY_ID.get(espn_id) if espn_id else None)
            or {}
        )

        stats_summary = ath.get('statsSummary') or ath_data.get('statsSummary') or {}
        record = ''
        tko_record = ''
        sub_record = ''
        for st in stats_summary.get('statistics', []) or []:
            key = (st.get('abbreviation') or st.get('displayName') or st.get('name') or '').strip()
            val = st.get('displayValue', '')
            low_key = key.lower()
            if key == 'W-L-D' or low_key == 'record':
                record = val
            elif key == '(T)KO' or 'tko' in low_key:
                tko_record = val
            elif key == 'SUB' or low_key == 'sub':
                sub_record = val

        last_five = []
        raw_events = ath_data.get('events') or ath.get('events') or []
        events_map = ath_data.get('eventsMap') or ath.get('eventsMap') or {}
        if isinstance(raw_events, dict):
            iter_events = list(raw_events.values())
        else:
            iter_events = [events_map.get(str(e), e) if not isinstance(e, dict) else e for e in raw_events]

        for ev in iter_events:
            if not isinstance(ev, dict):
                continue
            gr = str(ev.get('gameResult', '')).upper()
            if gr not in ('W', 'L', 'D', 'NC'):
                continue
            opp = ev.get('opponent') or {}
            opp_name = opp.get('displayName', opp.get('name', '')) if isinstance(opp, dict) else str(opp)
            opp_id = str(opp.get('id', '') if isinstance(opp, dict) else ev.get('opponentId', ''))
            ev_status = ev.get('status') or {}
            ev_res = ev_status.get('result') or {}
            method_str = (
                ev_res.get('displayName')
                or ev_res.get('shortDisplayName')
                or ev.get('resultText')
                or ev.get('method')
                or ev.get('decision')
                or ''
            )
            last_five.append({
                'event': ev.get('eventName') or ev.get('name') or ev.get('event', ''),
                'date': (ev.get('gameDate') or ev.get('date') or '')[:10],
                'opponent': opp_name,
                'opponentId': opp_id,
                'result': gr,
                'method': method_str,
                'round': ev_status.get('period') or ev.get('round', 0),
                'time': ev_status.get('displayClock') or ev.get('time', ''),
                'titleFight': bool(ev.get('titleFight') or ev.get('isTitleFight')),
            })
            if len(last_five) >= 5:
                break

        if not last_five and resolved_name:
            raw_fights = FIGHTS_BY_FIGHTER_NAME.get(resolved_name.lower(), [])
            sorted_fights = sorted(raw_fights, key=lambda x: x.get('date', ''), reverse=True)
            for rf in sorted_fights:
                rf1 = rf.get('fighter1', {})
                rf2 = rf.get('fighter2', {})
                is_f1 = rf1.get('name', '').strip().lower() == resolved_name.lower()
                me = rf1 if is_f1 else rf2
                opp = rf2 if is_f1 else rf1
                if me.get('winner'):
                    res = 'W'
                elif opp.get('winner'):
                    res = 'L'
                elif rf.get('method') or rf.get('round', 0) > 0:
                    res = 'D'
                else:
                    continue
                last_five.append({
                    'event': rf.get('event_name', 'UFC Event'),
                    'date': rf.get('date', ''),
                    'opponent': opp.get('name', ''),
                    'opponentId': str(opp.get('id', '') or ''),
                    'result': res,
                    'method': rf.get('method', ''),
                    'round': rf.get('round', 0),
                    'time': rf.get('time', ''),
                    'titleFight': bool(rf.get('title_fight') or rf.get('titleFight')),
                })
                if len(last_five) >= 5:
                    break

        stance_val = ath.get('stance')
        if isinstance(stance_val, dict):
            stance_text = stance_val.get('text', '')
        else:
            stance_text = stance_val or ''

        return {
            'id': espn_id or str(local.get('id', '')),
            'name': resolved_name,
            'nickname': ath.get('nickname') or local.get('nickname', ''),
            'age': ath.get('age') if ath.get('age') is not None else local.get('age'),
            'height': ath.get('displayHeight') or local.get('height', ''),
            'weight': ath.get('displayWeight') or local.get('weight', ''),
            'reach': ath.get('displayReach') or local.get('reach', ''),
            'stance': stance_text or local.get('stance', ''),
            'photoUrl': (ath.get('headshot') or {}).get('href', '') or local.get('photoUrl', ''),
            'flag': (ath.get('flag') or {}).get('href', '') or local.get('flag', ''),
            'citizenship': ath.get('citizenship') or local.get('citizenship', ''),
            'record': record or local.get('record', ''),
            'tkoRecord': tko_record,
            'subRecord': sub_record,
            'slpm': local.get('slpm'),
            'str_acc': local.get('str_acc'),
            'sapm': local.get('sapm'),
            'str_def': local.get('str_def'),
            'td_avg': local.get('td_avg'),
            'td_acc': local.get('td_acc'),
            'td_def': local.get('td_def'),
            'sub_avg': local.get('sub_avg'),
            'lastFiveFights': last_five,
        }

    def handle_ufc_matchup():
        """Return rich side-by-side fighter matchup profiles for two fighters."""
        f1_id = request.args.get('f1_id', '')
        f1_name = request.args.get('f1_name', '')
        f2_id = request.args.get('f2_id', '')
        f2_name = request.args.get('f2_name', '')
        with ThreadPoolExecutor(max_workers=2) as executor:
            fut1 = executor.submit(_build_fighter_profile, f1_id, f1_name)
            fut2 = executor.submit(_build_fighter_profile, f2_id, f2_name)
            p1 = fut1.result()
            p2 = fut2.result()
        return jsonify({'fighter1': p1, 'fighter2': p2})

    app.add_url_rule('/api/ufc/matchup', 'ufc_matchup', handle_ufc_matchup, methods=['GET'])

    # -----------------------------------------------------------------------
    # 3. FIGHTS ENDPOINTS
    # -----------------------------------------------------------------------

    def handle_list_fights():
        """List all fights with method, year, and search filters."""
        limit = _parse_int_arg(request.args.get('limit'), 50, min_value=1, max_value=200)
        offset = _parse_int_arg(request.args.get('offset'), 0, min_value=0)
        search = request.args.get('search', '').strip().lower()
        method = request.args.get('method', '').strip().lower()
        year = request.args.get('year', '').strip()
        return_format = request.args.get('format', '').strip().lower()

        results = list(FIGHTS)
        if search:
            results = [f for f in results if
                       search in f.get('fighter1', {}).get('name', '').lower() or
                       search in f.get('fighter2', {}).get('name', '').lower() or
                       search in f.get('event_name', '').lower()]

        if method:
            results = [f for f in results if method in f.get('method', '').lower()]

        if year:
            results = [f for f in results if f.get('date', '').startswith(year)]

        total = len(results)
        paginated = results[offset:offset + limit]

        if return_format == 'array':
            return jsonify(paginated)

        return jsonify({
            'total': total,
            'limit': limit,
            'offset': offset,
            'data': paginated
        })

    app.add_url_rule('/api/ufc/fights', 'ufc_fights_list', handle_list_fights, methods=['GET'])
    app.add_url_rule('/api/fights', 'fights_list', handle_list_fights, methods=['GET'])

    def handle_get_fight(fight_id):
        """Get round-by-round and fight statistics for a specific fight."""
        fight = FIGHTS_BY_ID.get(str(fight_id))
        if not fight:
            return jsonify({'error': 'Fight not found'}), 404
        fight_copy = dict(fight)
        stats_payload = compute_ufc_bout_stats(
            fight_id,
            event_id=fight_copy.get('event_id'),
            f1_id=(fight_copy.get('fighter1') or {}).get('id'),
            f2_id=(fight_copy.get('fighter2') or {}).get('id'),
            f1_name=(fight_copy.get('fighter1') or {}).get('name'),
            f2_name=(fight_copy.get('fighter2') or {}).get('name'),
            cache_store=cache,
        )
        fight_copy['stats'] = stats_payload
        return jsonify(fight_copy)

    app.add_url_rule('/api/ufc/fights/<fight_id>', 'ufc_get_fight', handle_get_fight, methods=['GET'])
    app.add_url_rule('/api/fights/<fight_id>', 'get_fight', handle_get_fight, methods=['GET'])

    @app.route('/api/ufc/bouts/<bout_id>/stats')
    def ufc_bout_stats(bout_id):
        if not SAFE_SLUG_REGEX.match(bout_id or ''):
            return jsonify({'error': 'Invalid bout ID'}), 400
        try:
            payload = compute_ufc_bout_stats(
                bout_id,
                event_id=request.args.get('event_id'),
                f1_id=request.args.get('f1_id'),
                f2_id=request.args.get('f2_id'),
                f1_name=request.args.get('f1_name'),
                f2_name=request.args.get('f2_name'),
                cache_store=cache,
            )
            return jsonify(payload), 200
        except Exception as e:
            print(f"ERROR ufc bout stats {bout_id}:", e)
            return jsonify({
                'boutId': str(bout_id),
                'eventId': str(request.args.get('event_id') or ''),
                'available': False,
                'source': None,
                'fighter1': {'id': str(request.args.get('f1_id') or ''), 'name': str(request.args.get('f1_name') or ''), 'stats': None},
                'fighter2': {'id': str(request.args.get('f2_id') or ''), 'name': str(request.args.get('f2_name') or ''), 'stats': None},
            }), 200

    @app.route('/api/ufc/bouts/<bout_id>/ratings')
    def ufc_bout_ratings(bout_id):
        if not SAFE_SLUG_REGEX.match(bout_id or ''):
            return jsonify({'error': 'Invalid bout ID'}), 400
        try:
            snapshot = compute_ufc_cir_snapshot(bout_id, cache)
            if snapshot is None:
                return jsonify({'error': 'Ratings snapshot not found', 'bout_id': bout_id}), 404
            return jsonify(snapshot), 200
        except ProviderUnavailableError:
            return jsonify({'error': 'UFC ratings temporarily unavailable', 'bout_id': bout_id}), 503
        except ValueError:
            return jsonify({'error': 'Ratings snapshot not found', 'bout_id': bout_id}), 404
        except Exception as e:
            print(f"ERROR ufc bout ratings {bout_id}:", e)
            return jsonify({'error': 'Ratings snapshot not found', 'bout_id': bout_id}), 404

    # -----------------------------------------------------------------------
    # 4. STATS & ANALYTICS ENDPOINTS
    # -----------------------------------------------------------------------

    def handle_stat_leaders():
        """
        Get stat leaders for specific metrics (slpm, str_acc, td_avg, etc.)
        Supports both single-stat query (ufc-stats-api) and multi-category (frontend).
        """
        stat = request.args.get('stat', '').strip().lower()
        limit = _parse_int_arg(request.args.get('limit'), 10, min_value=1, max_value=50)
        min_fights = _parse_int_arg(request.args.get('min_fights'), 5, min_value=1)

        ALLOWED_LEADER_STATS = {
            'slpm', 'str_acc', 'sapm', 'str_def',
            'td_avg', 'td_acc', 'td_def', 'sub_avg', 'wins',
        }

        # Helper to compute leaders for a given metric
        def get_leaders_for_stat(s_name, lim=10, min_f=5):
            qualified = [
                f for f in FIGHTERS
                if (f.get('wins', 0) + f.get('losses', 0) + f.get('draws', 0)) >= min_f
            ]
            def _num_val(fighter, key):
                val = fighter.get(key)
                if val is None or val == '':
                    return None
                try:
                    return float(val)
                except (TypeError, ValueError):
                    return None

            if s_name == 'wins':
                sorted_f = sorted(qualified, key=lambda x: _num_val(x, 'wins') or 0.0, reverse=True)
            elif s_name == 'sapm':
                # For strikes absorbed, lower is better
                sorted_f = sorted(
                    [f for f in qualified if (_num_val(f, s_name) or 0.0) > 0],
                    key=lambda x: _num_val(x, s_name) or 0.0,
                    reverse=False,
                )
            else:
                sorted_f = sorted(
                    [f for f in qualified if _num_val(f, s_name) is not None],
                    key=lambda x: _num_val(x, s_name) or 0.0,
                    reverse=True,
                )

            out = []
            for i, f in enumerate(sorted_f[:lim]):
                out.append({
                    'rank': i + 1,
                    'id': f.get('id'),
                    'name': f.get('name'),
                    'value': f.get(s_name) if s_name != 'wins' else f.get('wins'),
                    'record': f.get('record', ''),
                    'division': f.get('division', ''),
                    'stance': f.get('stance', '')
                })
            return out

        # If specific stat requested, return the single-stat response format
        if stat:
            if stat not in ALLOWED_LEADER_STATS:
                return jsonify({'error': f"Invalid stat '{stat}'"}), 400
            leaders = get_leaders_for_stat(stat, limit, min_fights)
            return jsonify({
                'stat': stat,
                'min_fights': min_fights,
                'leaders': leaders
            })

        # Otherwise return all categories for the frontend dashboard
        return jsonify({
            'Striking (SLpM)': get_leaders_for_stat('slpm', limit, min_fights),
            'Strike Accuracy': get_leaders_for_stat('str_acc', limit, min_fights),
            'Takedowns (Avg)': get_leaders_for_stat('td_avg', limit, min_fights),
            'Takedown Defense': get_leaders_for_stat('td_def', limit, min_fights),
            'Submissions': get_leaders_for_stat('sub_avg', limit, min_fights),
            'Total Wins': get_leaders_for_stat('wins', limit, 1),
            'Strike Defense': get_leaders_for_stat('str_def', limit, min_fights),
        })

    app.add_url_rule('/api/ufc/stats/leaders', 'ufc_stat_leaders', handle_stat_leaders, methods=['GET'])
    app.add_url_rule('/api/stats/leaders', 'stat_leaders', handle_stat_leaders, methods=['GET'])

    def handle_stats_overview():
        """Get overview statistics about the UFC database."""
        if OVERVIEW:
            return jsonify(OVERVIEW)
        # Compute if not loaded
        stances = {
            'orthodox': len([f for f in FIGHTERS if f.get('stance', '').lower() == 'orthodox']),
            'southpaw': len([f for f in FIGHTERS if f.get('stance', '').lower() == 'southpaw']),
            'switch': len([f for f in FIGHTERS if f.get('stance', '').lower() == 'switch']),
        }
        return jsonify({
            'total_fighters': len(FIGHTERS),
            'total_events': len(EVENTS),
            'total_fights': len(FIGHTS),
            'champions': len([f for f in FIGHTERS if f.get('is_champion')]),
            'last_updated': datetime.now(timezone.utc).isoformat(),
            'stances': stances
        })

    app.add_url_rule('/api/ufc/stats/overview', 'ufc_stats_overview', handle_stats_overview, methods=['GET'])
    app.add_url_rule('/api/stats/overview', 'stats_overview', handle_stats_overview, methods=['GET'])

    # -----------------------------------------------------------------------
    # 5. RANKINGS & HISTORY
    # -----------------------------------------------------------------------

    def handle_ufc_rankings():
        """Fetch live official rankings by weight class from ESPN MMA API."""
        try:
            data = cache.get_with_swr('ufc:rankings', compute_ufc_rankings, ttl=3600, swr_ttl=86400)
            return jsonify(data or {})
        except Exception as e:
            print("ERROR ufc rankings:", e)
            return jsonify({})

    app.add_url_rule('/api/ufc/rankings', 'ufc_rankings', handle_ufc_rankings, methods=['GET'])
    app.add_url_rule('/api/rankings', 'rankings', handle_ufc_rankings, methods=['GET'])

    @app.route('/api/ufc/history')
    def ufc_history():
        history = [
            {'year': '2026', 'events': 44, 'titleFights': 14, 'highlight': 'Next generation championship era'},
            {'year': '2025', 'events': 42, 'titleFights': 13, 'highlight': 'Global stadium tour and international title defenses'},
            {'year': '2024', 'events': 42, 'titleFights': 14, 'highlight': 'Historic UFC 300 milestone event in Las Vegas'},
            {'year': '2023', 'events': 42, 'titleFights': 15, 'highlight': 'Islam Makhachev & Jon Jones pound-for-pound dominance'},
            {'year': '2022', 'events': 42, 'titleFights': 14, 'highlight': 'Israel Adesanya & Leon Edwards iconic title moments'},
            {'year': '2021', 'events': 41, 'titleFights': 16, 'highlight': 'Kamaru Usman welterweight reign'},
            {'year': '2020', 'events': 37, 'titleFights': 11, 'highlight': 'COVID-era "Fight Island" events in Abu Dhabi'},
            {'year': '2019', 'events': 42, 'titleFights': 14, 'highlight': 'Jorge Masvidal BMF title & fastest KO in history'},
            {'year': '2018', 'events': 39, 'titleFights': 14, 'highlight': 'Khabib vs McGregor UFC 229 record PPV'},
            {'year': '2017', 'events': 38, 'titleFights': 12, 'highlight': 'UFC debut on ESPN networks'},
            {'year': '2016', 'events': 40, 'titleFights': 15, 'highlight': 'Conor McGregor simultaneous double champion'},
        ]
        return jsonify(history)

    # -----------------------------------------------------------------------
    # Prewarm tasks
    # -----------------------------------------------------------------------
    def prewarm_ufc():
        tasks = [
            ('ufc:events', compute_ufc_events, 60, 600),
            ('ufc:fighters', compute_ufc_fighters, 1800, 86400),
            ('ufc:rankings', compute_ufc_rankings, 3600, 86400),
        ]
        for key, fn, ttl, swr_ttl in tasks:
            try:
                val = fn()
                if val:
                    cache.set(key, val, ttl=ttl, swr_ttl=swr_ttl)
            except Exception as e:
                print(f"[PREWARM-UFC] Notice: could not pre-warm {key}: {e}")

    return prewarm_ufc
