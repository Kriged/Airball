"""Sport data feed adapters for the Contextual Impact Rating (CIR v1.0) engine.

Converts vendor-specific live and historical play-by-play payloads (ESPN NBA
summaries/plays and coordinate-rich or event-only football feeds) into
``NormalizedEvent`` records using only the Python standard library.
"""

from __future__ import annotations

import re
from typing import Any, Optional

from .engine import MatchRatingEngine
from .math_core import load_profile
from .models import NormalizedEvent

_BASKETBALL_ROLE_MAP: dict[str, str] = {
    "PG": "G",
    "SG": "G",
    "G": "G",
    "GUARD": "G",
    "POINT GUARD": "G",
    "SHOOTING GUARD": "G",
    "SF": "F",
    "PF": "F",
    "F": "F",
    "FORWARD": "F",
    "SMALL FORWARD": "F",
    "POWER FORWARD": "F",
    "C": "C",
    "CENTER": "C",
}

_FOOTBALL_ROLE_MAP: dict[str, str] = {
    "GK": "GK",
    "G": "GK",
    "GOALKEEPER": "GK",
    "KEEPER": "GK",
    "CB": "DEF",
    "LB": "DEF",
    "RB": "DEF",
    "DF": "DEF",
    "DEF": "DEF",
    "D": "DEF",
    "WB": "DEF",
    "LWB": "DEF",
    "RWB": "DEF",
    "LCB": "DEF",
    "RCB": "DEF",
    "SW": "DEF",
    "DEFENDER": "DEF",
    "CM": "MID",
    "CDM": "MID",
    "CAM": "MID",
    "LM": "MID",
    "RM": "MID",
    "MF": "MID",
    "MID": "MID",
    "M": "MID",
    "DM": "MID",
    "AM": "MID",
    "LCM": "MID",
    "RCM": "MID",
    "LDM": "MID",
    "RDM": "MID",
    "LAM": "MID",
    "RAM": "MID",
    "MIDFIELDER": "MID",
    "ST": "FWD",
    "CF": "FWD",
    "LW": "FWD",
    "RW": "FWD",
    "FW": "FWD",
    "FWD": "FWD",
    "F": "FWD",
    "SS": "FWD",
    "LS": "FWD",
    "RS": "FWD",
    "LF": "FWD",
    "RF": "FWD",
    "FORWARD": "FWD",
    "STRIKER": "FWD",
    "WINGER": "FWD",
    "ATTACKER": "FWD",
}

_CANONICAL_FOOTBALL_EVENTS: frozenset[str] = frozenset(
    {
        "goal",
        "penalty_goal",
        "penalty_won",
        "big_chance_created",
        "key_pass",
        "progressive_pass",
        "shot_on_target_saved",
        "big_chance_missed",
        "penalty_missed",
        "save_routine",
        "save_inside_box",
        "interception",
        "interception_high_value",
        "tackle_won",
        "last_man_tackle",
        "clearance_goal_line",
        "ball_recovery",
        "successful_dribble",
        "turnover_midfield",
        "error_leading_to_shot",
        "error_leading_to_goal",
        "penalty_conceded",
        "own_goal",
        "yellow_card",
        "red_card",
        "sub_in",
        "sub_out",
        "clock_tick",
    }
)

_CANONICAL_BASKETBALL_EVENTS: frozenset[str] = frozenset(
    {
        "fg2_made",
        "fg2_missed",
        "fg3_made",
        "fg3_missed",
        "ft_made",
        "ft_missed",
        "offensive_rebound",
        "defensive_rebound",
        "steal",
        "block",
        "charge_drawn",
        "turnover_live_ball",
        "turnover_dead_ball",
        "foul_shooting",
        "foul_personal",
        "foul_flagrant_tech",
        "sub_in",
        "sub_out",
        "clock_tick",
    }
)

_NFL_ROLE_MAP: dict[str, str] = {
    "QB": "QB",
    "QUARTERBACK": "QB",
    "RB": "RB",
    "HB": "RB",
    "FB": "RB",
    "RUNNING BACK": "RB",
    "HALFBACK": "RB",
    "FULLBACK": "RB",
    "WR": "WR",
    "WIDE RECEIVER": "WR",
    "TE": "TE",
    "TIGHT END": "TE",
    "OL": "OL",
    "OT": "OL",
    "OG": "OL",
    "LT": "OL",
    "LG": "OL",
    "C": "OL",
    "OC": "OL",
    "RG": "OL",
    "RT": "OL",
    "T": "OL",
    "G": "OL",
    "LS": "OL",
    "OFFENSIVE LINE": "OL",
    "OFFENSIVE TACKLE": "OL",
    "OFFENSIVE GUARD": "OL",
    "CENTER": "OL",
    "IDL": "IDL",
    "DT": "IDL",
    "NT": "IDL",
    "DL": "IDL",
    "DEFENSIVE TACKLE": "IDL",
    "NOSE TACKLE": "IDL",
    "DEFENSIVE LINEMAN": "IDL",
    "EDGE": "EDGE",
    "DE": "EDGE",
    "LDE": "EDGE",
    "RDE": "EDGE",
    "OLB": "EDGE",
    "DEFENSIVE END": "EDGE",
    "LB": "LB",
    "ILB": "LB",
    "MLB": "LB",
    "WLB": "LB",
    "SLB": "LB",
    "LINEBACKER": "LB",
    "CB": "CB",
    "DB": "CB",
    "CORNERBACK": "CB",
    "DEFENSIVE BACK": "CB",
    "S": "S",
    "FS": "S",
    "SS": "S",
    "SAFETY": "S",
    "FREE SAFETY": "S",
    "STRONG SAFETY": "S",
    "K": "K",
    "PK": "K",
    "KICKER": "K",
    "PLACEKICKER": "K",
    "P": "P",
    "PUNTER": "P",
}

_NFL_ROLE_PRIORITY: dict[str, int] = {
    "QB": 12,
    "RB": 11,
    "WR": 10,
    "TE": 9,
    "K": 8,
    "P": 7,
    "EDGE": 6,
    "IDL": 5,
    "LB": 4,
    "CB": 3,
    "S": 2,
    "OL": 1,
    "DEFAULT": 0,
}

_NFL_CATEGORY_DEFAULT_ROLE: dict[str, str] = {
    "passing": "QB",
    "rushing": "RB",
    "receiving": "WR",
    "kicking": "K",
    "punting": "P",
    "defensive": "LB",
    "interceptions": "CB",
    "kickreturns": "WR",
    "puntreturns": "WR",
}

_CANONICAL_NFL_EVENTS: frozenset[str] = frozenset(
    {
        "pass_completion_short",
        "pass_completion_first_down",
        "pass_completion_explosive",
        "pass_td",
        "pass_incompletion",
        "pass_incompletion_3rd_down",
        "pass_dropped",
        "qb_scramble_first_down",
        "turnover_worthy_play",
        "interception_thrown",
        "sack_taken",
        "intentional_grounding",
        "rush_gain",
        "rush_first_down",
        "rush_explosive",
        "rush_td",
        "rush_stuffed",
        "broken_tackle",
        "fumble_lost",
        "fumble_recovered_offense",
        "two_pt_conversion_good",
        "ol_pancake_key_block",
        "ol_pressure_allowed",
        "ol_sack_allowed",
        "interception_caught",
        "pick_six_scored",
        "forced_fumble_recovered",
        "sack_made",
        "qb_hit_pressure",
        "tackle_for_loss",
        "fourth_down_stop",
        "tackle_solo_stop",
        "missed_tackle",
        "pass_defended",
        "coverage_td_allowed",
        "safety_scored_def",
        "fg_made_short",
        "fg_made_long",
        "fg_missed",
        "xp_made",
        "xp_missed",
        "kick_blocked",
        "punt_inside_20",
        "return_td",
        "penalty_minor",
        "penalty_major",
        "penalty_drawn_dpi",
        "sub_in",
        "sub_out",
        "clock_tick",
    }
)

_UFC_ROLE_MAP: dict[str, str] = {
    "STRIKER": "STRIKER",
    "BOXER": "STRIKER",
    "KICKBOXER": "STRIKER",
    "MUAY THAI": "STRIKER",
    "STANDUP": "STRIKER",
    "KARATE": "STRIKER",
    "TAEKWONDO": "STRIKER",
    "GRAPPLER": "GRAPPLER",
    "WRESTLER": "GRAPPLER",
    "WRESTLING": "GRAPPLER",
    "BJJ": "GRAPPLER",
    "JIU-JITSU": "GRAPPLER",
    "BRAZILIAN JIU-JITSU": "GRAPPLER",
    "JUDO": "GRAPPLER",
    "SAMBO": "GRAPPLER",
    "SUBMISSION": "GRAPPLER",
    "ALLROUND": "ALLROUND",
    "ALL-ROUND": "ALLROUND",
    "ALLROUNDER": "ALLROUND",
    "ALL-ROUNDER": "ALLROUND",
    "MIXED": "ALLROUND",
    "MMA": "ALLROUND",
    "WELL-ROUNDED": "ALLROUND",
}

_CANONICAL_UFC_EVENTS: frozenset[str] = frozenset(
    {
        "sig_strike_head_distance",
        "sig_strike_body_distance",
        "sig_strike_leg_distance",
        "sig_strike_clinch",
        "sig_strike_ground_heavy",
        "sig_strike_missed",
        "strike_defended_slip",
        "fighter_rocked_wobbled",
        "knockdown_flash",
        "knockdown_heavy",
        "cut_or_swelling_inflicted",
        "takedown_landed_guard",
        "takedown_landed_dominant",
        "takedown_defended",
        "position_advance_mount_back",
        "guard_pass",
        "reversal_sweep",
        "control_time_30s_active",
        "control_time_30s_passive",
        "sub_attempt_shallow",
        "sub_attempt_deep_locked",
        "sub_escape",
        "ko_tko_finish",
        "submission_finish",
        "doctor_stoppage_win",
        "foul_warning",
        "point_deduction",
        "dq_loss",
        "sub_in",
        "sub_out",
        "clock_tick",
    }
)


def _safe_int(value: Any, default: int = 0) -> int:
    try:
        if value is None or value == "":
            return default
        return int(float(value))
    except (TypeError, ValueError):
        return default


def _safe_float(value: Any) -> Optional[float]:
    try:
        if value is None or value == "":
            return None
        return float(value)
    except (TypeError, ValueError):
        return None


def _extract_participant_ids(raw_obj: dict[str, Any]) -> list[str]:
    participants = raw_obj.get("participants") or []
    ids: list[str] = []
    for p in participants:
        if not isinstance(p, dict):
            continue
        athlete = p.get("athlete")
        pid = athlete.get("id") if isinstance(athlete, dict) else p.get("id")
        if pid is not None and str(pid).strip():
            ids.append(str(pid).strip())
    return ids


def _parse_espn_nba_coordinates(
    play: dict[str, Any],
) -> tuple[Optional[float], Optional[float]]:
    """Map ESPN NBA court coordinates (0..50) to normalized [0, 100], or (None, None)."""
    coord = play.get("coordinate")
    if not isinstance(coord, dict):
        return None, None
    raw_x = _safe_float(coord.get("x"))
    raw_y = _safe_float(coord.get("y"))
    if raw_x is None or raw_y is None:
        return None, None
    # ESPN uses huge negative sentinels (e.g., -214748340) for plays without coords.
    if raw_x < -10.0 or raw_x > 60.0 or raw_y < -10.0 or raw_y > 60.0:
        return None, None
    x_norm = round(max(0.0, min(100.0, raw_x * 2.0)), 2)
    y_norm = round(max(0.0, min(100.0, raw_y * 2.0)), 2)
    return x_norm, y_norm


def _parse_minutes_string(raw_min: Any) -> float:
    """Parse ESPN boxscore MIN values such as '34', '34:15', or '--'."""
    if raw_min is None:
        return 0.0
    text = str(raw_min).strip()
    if not text or text in ("--", "-", "DNP", "N/A"):
        return 0.0
    if ":" in text:
        parts = text.split(":", 1)
        mins = _safe_float(parts[0]) or 0.0
        secs = _safe_float(parts[1]) or 0.0
        return round(max(0.0, mins + secs / 60.0), 4)
    val = _safe_float(text)
    return round(max(0.0, val), 4) if val is not None else 0.0


def normalize_basketball_role(raw_pos: str | None) -> str:
    """Normalize raw basketball position strings into G, F, C, or DEFAULT."""
    if not raw_pos:
        return "DEFAULT"
    cleaned = str(raw_pos).strip().upper()
    if not cleaned:
        return "DEFAULT"
    if cleaned in _BASKETBALL_ROLE_MAP:
        return _BASKETBALL_ROLE_MAP[cleaned]
    for sep in ("/", "-", ","):
        if sep in cleaned:
            first = cleaned.split(sep, 1)[0].strip()
            if first in _BASKETBALL_ROLE_MAP:
                return _BASKETBALL_ROLE_MAP[first]
    return "DEFAULT"


def _period_clock_to_minute(
    period: int,
    clock_display: str | None,
    reg_periods: int,
    reg_len: float,
    ot_len: float,
) -> float:
    """Convert period + countdown clock ('MM:SS' or 'SS.s') into elapsed match minutes."""
    p = _safe_int(period, default=1)
    if p < 1:
        p = 1

    if p <= reg_periods:
        period_len = reg_len
        period_start = (p - 1) * reg_len
    else:
        period_len = ot_len
        period_start = reg_periods * reg_len + (p - reg_periods - 1) * ot_len

    if clock_display is None:
        return round(period_start, 4)

    text = str(clock_display).strip()
    if not text:
        return round(period_start, 4)

    remaining: Optional[float] = None
    if ":" in text:
        mins_str, secs_str = text.split(":", 1)
        mins = _safe_float(mins_str) if mins_str.strip() else 0.0
        secs = _safe_float(secs_str)
        if mins is not None and secs is not None:
            remaining = mins + (secs / 60.0)
    else:
        secs = _safe_float(text)
        if secs is not None:
            remaining = secs / 60.0

    if remaining is None:
        return round(period_start, 4)

    remaining = max(0.0, min(period_len, remaining))
    return round(period_start + (period_len - remaining), 4)


def espn_nba_clock_to_minute(period: int, clock_display: str | None) -> float:
    """Convert ESPN NBA period + clock string ('MM:SS' or 'SS.s') to elapsed minutes."""
    return _period_clock_to_minute(period, clock_display, reg_periods=4, reg_len=12.0, ot_len=5.0)


def build_nba_lineups_from_summary(
    summary: dict,
) -> tuple[list[dict], list[dict], dict]:
    """Extract normalized home/away lineups and match metadata from an ESPN NBA summary."""
    header = summary.get("header") or {}
    competitions = header.get("competitions") or []
    comp = competitions[0] if competitions else {}
    competitors = comp.get("competitors") or []

    home_team_id = ""
    away_team_id = ""
    team_side_map: dict[str, str] = {}

    for c in competitors:
        team_info = c.get("team") or {}
        tid = team_info.get("id") if team_info.get("id") is not None else c.get("id")
        if tid is None:
            continue
        tid_str = str(tid).strip()
        side = str(c.get("homeAway") or "").strip().lower()
        if side == "home":
            home_team_id = tid_str
            team_side_map[tid_str] = "home"
        elif side == "away":
            away_team_id = tid_str
            team_side_map[tid_str] = "away"

    boxscore_players = (summary.get("boxscore") or {}).get("players") or []

    # Fallback team ID resolution when header competitors are incomplete.
    if (not home_team_id or not away_team_id) and boxscore_players:
        for idx, team_box in enumerate(boxscore_players):
            tid = (team_box.get("team") or {}).get("id")
            if tid is None:
                continue
            tid_str = str(tid).strip()
            if tid_str in team_side_map:
                continue
            explicit_side = str(team_box.get("homeAway") or "").strip().lower()
            if explicit_side in ("home", "away"):
                team_side_map[tid_str] = explicit_side
            elif len(boxscore_players) == 2:
                if idx == 0 and not away_team_id:
                    team_side_map[tid_str] = "away"
                elif not home_team_id:
                    team_side_map[tid_str] = "home"
                else:
                    team_side_map[tid_str] = "away"
            elif not home_team_id:
                team_side_map[tid_str] = "home"
            else:
                team_side_map[tid_str] = "away"

            if team_side_map[tid_str] == "home" and not home_team_id:
                home_team_id = tid_str
            elif team_side_map[tid_str] == "away" and not away_team_id:
                away_team_id = tid_str

    home_lineup: list[dict] = []
    away_lineup: list[dict] = []
    athlete_to_team: dict[str, str] = {}
    athlete_names: dict[str, str] = {}

    for team_box in boxscore_players:
        t_id_raw = (team_box.get("team") or {}).get("id")
        team_id = str(t_id_raw).strip() if t_id_raw is not None else ""
        side = team_side_map.get(team_id)
        if side is None:
            if "home" not in team_side_map.values():
                side = "home"
                if team_id and not home_team_id:
                    home_team_id = team_id
            else:
                side = "away"
                if team_id and not away_team_id:
                    away_team_id = team_id
            if team_id:
                team_side_map[team_id] = side

        statistics_list = team_box.get("statistics") or []
        if not statistics_list:
            continue

        # Locate primary player statistics block (contains MIN or athletes).
        stat_block = next(
            (s for s in statistics_list if s.get("athletes")),
            statistics_list[0],
        )
        stat_names = stat_block.get("names") or []
        min_idx = stat_names.index("MIN") if "MIN" in stat_names else None
        athletes = stat_block.get("athletes") or []

        parsed_team: list[dict] = []
        seen_ids: set[str] = set()
        has_explicit_starter = False

        for idx, ath in enumerate(athletes):
            athlete_info = ath.get("athlete") or {}
            raw_pid = athlete_info.get("id")
            name = (
                athlete_info.get("displayName")
                or athlete_info.get("shortName")
                or "Unknown"
            )
            pid = (
                str(raw_pid).strip()
                if raw_pid is not None and str(raw_pid).strip()
                else f"{team_id or side}-{idx}"
            )
            if pid in seen_ids:
                continue
            seen_ids.add(pid)

            raw_pos = athlete_info.get("position")
            if isinstance(raw_pos, dict):
                pos_str = raw_pos.get("abbreviation") or raw_pos.get("name")
            else:
                pos_str = raw_pos
            role = normalize_basketball_role(pos_str)

            did_not_play = bool(ath.get("didNotPlay", False))
            stats_arr = ath.get("stats") or []
            if min_idx is not None and min_idx < len(stats_arr):
                minutes_boxscore = _parse_minutes_string(stats_arr[min_idx])
            else:
                minutes_boxscore = 0.0

            starter_val = ath.get("starter")
            if starter_val is True:
                has_explicit_starter = True

            athlete_to_team[pid] = team_id
            athlete_names[pid] = str(name)
            parsed_team.append(
                {
                    "player_id": pid,
                    "name": str(name),
                    "team_id": team_id,
                    "role": role,
                    "starter": bool(starter_val) if starter_val is not None else False,
                    "minutes_boxscore": minutes_boxscore,
                    "did_not_play": did_not_play,
                }
            )

        if not has_explicit_starter:
            starters_assigned = 0
            for item in parsed_team:
                if not item["did_not_play"] and starters_assigned < 5:
                    item["starter"] = True
                    starters_assigned += 1

        if side == "home":
            home_lineup.extend(parsed_team)
        else:
            away_lineup.extend(parsed_team)

    status_obj = comp.get("status") or header.get("status") or summary.get("status") or {}
    status_type = status_obj.get("type") or {}
    status_name = str(status_type.get("name") or "").upper()
    is_final = bool(
        status_type.get("completed")
        or status_type.get("state") == "post"
        or "FINAL" in status_name
    )

    status_period = _safe_int(status_obj.get("period"), default=0)
    status_clock_str = status_obj.get("displayClock")
    status_clock_min = 0.0
    if status_period >= 1:
        if is_final and not status_clock_str:
            status_clock_min = espn_nba_clock_to_minute(status_period, "0:00")
        else:
            status_clock_min = espn_nba_clock_to_minute(status_period, status_clock_str)

    max_play_clock = 0.0
    for play in summary.get("plays") or []:
        p_num = _safe_int((play.get("period") or {}).get("number"), default=1)
        c_disp = (play.get("clock") or {}).get("displayValue")
        m = espn_nba_clock_to_minute(p_num, c_disp)
        if m > max_play_clock:
            max_play_clock = m

    final_clock_minute = max(status_clock_min, max_play_clock)

    meta = {
        "home_team_id": home_team_id,
        "away_team_id": away_team_id,
        "athlete_to_team": athlete_to_team,
        "athlete_names": athlete_names,
        "final_clock_minute": final_clock_minute,
        "is_final": is_final,
    }
    return home_lineup, away_lineup, meta


def _resolve_team_side(
    team_id: str,
    home_team_id: str,
    away_team_id: str,
) -> tuple[bool, str]:
    home_id = str(home_team_id)
    away_id = str(away_team_id)
    if team_id and team_id == home_id:
        return True, away_id
    if team_id and team_id == away_id:
        return False, home_id
    return True, away_id


def espn_nba_play_to_events(
    play: dict,
    match_id: str,
    home_team_id: str,
    away_team_id: str,
    athlete_to_team: dict[str, str] | None = None,
) -> list[NormalizedEvent]:
    """Map a single ESPN NBA play object into 0, 1, or 2 NormalizedEvent instances."""
    if not isinstance(play, dict):
        return []

    home_id = str(home_team_id or "")
    away_id = str(away_team_id or "")
    ath_team = athlete_to_team or {}

    raw_id = play.get("id")
    if raw_id is None or str(raw_id).strip() == "":
        raw_id = play.get("sequenceNumber")
    period_num = _safe_int((play.get("period") or {}).get("number"), default=1)
    clock_display = (play.get("clock") or {}).get("displayValue")
    clock_minute = espn_nba_clock_to_minute(period_num, clock_display)
    eid = (
        str(raw_id).strip()
        if raw_id is not None and str(raw_id).strip()
        else f"{match_id}:p{period_num}:{clock_minute}"
    )

    type_text = str((play.get("type") or {}).get("text") or "").strip().lower()
    raw_text = str(play.get("text") or "").strip()
    text = raw_text.lower()

    action_raw = str(play.get("action") or "").strip().lower()
    if play.get("deleted") is True:
        action = "delete"
    elif action_raw in ("add", "update", "delete"):
        action = action_raw
    else:
        action = "add"

    score_home = _safe_int(play.get("homeScore"), default=0)
    score_away = _safe_int(play.get("awayScore"), default=0)

    participants = _extract_participant_ids(play)
    raw_team_id = (play.get("team") or {}).get("id")
    team_id = str(raw_team_id).strip() if raw_team_id is not None else ""
    if not team_id and participants:
        team_id = ath_team.get(participants[0], "")
    if not team_id:
        team_id = home_id

    is_home, opposing_team_id = _resolve_team_side(team_id, home_id, away_id)
    label = raw_text or type_text or None
    x_start, y_start = _parse_espn_nba_coordinates(play)

    def _make_event(
        event_id: str,
        event_type: str,
        ev_team_id: str,
        primary_id: Optional[str] = None,
        secondary_id: Optional[str] = None,
        with_coords: bool = False,
    ) -> NormalizedEvent:
        ev_is_home = ev_team_id == home_id if ev_team_id in (home_id, away_id) else is_home
        return NormalizedEvent(
            event_id=event_id,
            match_id=str(match_id),
            sport="basketball",
            clock_minute=clock_minute,
            event_type=event_type,
            team_id=ev_team_id,
            primary_player_id=primary_id,
            secondary_player_id=secondary_id,
            score_home=score_home,
            score_away=score_away,
            is_home_team=ev_is_home,
            x_start=x_start if with_coords else None,
            y_start=y_start if with_coords else None,
            action=action,  # type: ignore[arg-type]
            label=label,
        )

    # 1. Period end markers -> clock_tick
    if any(
        marker in type_text or marker in text
        for marker in ("end of the", "end of period", "end period", "end of game")
    ):
        return [_make_event(eid, "clock_tick", team_id)]

    # 2. Ignore timeouts / jump balls / period starts / admin markers
    if any(
        skip in type_text or skip in text
        for skip in (
            "timeout",
            "jumpball",
            "jump ball",
            "start of",
            "instant replay",
            "coach's challenge",
        )
    ):
        return []

    # 3. Substitutions -> explicit sub_out and sub_in
    if "substitution" in type_text or "enters the game for" in text:
        if not participants:
            return []
        events: list[NormalizedEvent] = []
        if len(participants) >= 2:
            incoming_id = participants[0]
            outgoing_id = participants[1]
            out_team = ath_team.get(outgoing_id, team_id)
            in_team = ath_team.get(incoming_id, team_id)
            events.append(_make_event(f"{eid}:sub_out", "sub_out", out_team, outgoing_id))
            events.append(_make_event(f"{eid}:sub_in", "sub_in", in_team, incoming_id))
            return events
        only_id = participants[0]
        only_team = ath_team.get(only_id, team_id)
        if "leaves" in text or "exits" in text:
            return [_make_event(f"{eid}:sub_out", "sub_out", only_team, only_id)]
        return [_make_event(f"{eid}:sub_in", "sub_in", only_team, only_id)]

    # 4. Free throws (check before general shootingPlay since FTs often set shootingPlay=True)
    if (
        "free throw" in type_text
        or "free throw" in text
        or play.get("pointsAttempted") == 1
        or play.get("scoreValue") == 1
    ):
        if not participants:
            return []
        ft_type = "ft_made" if play.get("scoringPlay") else "ft_missed"
        return [_make_event(eid, ft_type, team_id, participants[0])]

    # 5. Field Goals (2PT / 3PT) — made, missed, assists, blocks
    is_three = (
        play.get("pointsAttempted") == 3
        or play.get("scoreValue") == 3
        or "three point" in type_text
        or "three point" in text
        or "3-pt" in text
        or "3pt" in text
    )
    is_shot = bool(
        play.get("shootingPlay")
        or play.get("scoringPlay")
        or play.get("pointsAttempted") in (2, 3)
        or play.get("scoreValue") in (2, 3)
    )
    if is_shot:
        if not participants:
            return []
        shooter_id = participants[0]
        if play.get("scoringPlay"):
            fg_type = "fg3_made" if is_three else "fg2_made"
            assister_id: Optional[str] = None
            if (
                len(participants) >= 2
                and participants[1] != shooter_id
                and "assist" in text
            ):
                assister_id = participants[1]
            return [
                _make_event(
                    eid,
                    fg_type,
                    team_id,
                    shooter_id,
                    assister_id,
                    with_coords=True,
                )
            ]

        fg_miss_type = "fg3_missed" if is_three else "fg2_missed"
        events = [
            _make_event(
                eid,
                fg_miss_type,
                team_id,
                shooter_id,
                with_coords=True,
            )
        ]
        if (
            ("block" in type_text or "blocks" in text or "blocked" in text)
            and len(participants) >= 2
            and participants[1] != shooter_id
        ):
            blocker_id = participants[1]
            blocker_team = ath_team.get(blocker_id, opposing_team_id)
            if blocker_team == team_id and opposing_team_id:
                blocker_team = opposing_team_id
            events.append(
                _make_event(
                    f"{eid}:block",
                    "block",
                    blocker_team,
                    blocker_id,
                    None,
                    with_coords=True,
                )
            )
        return events

    # 6. Rebounds
    if "rebound" in type_text or "rebound" in text:
        if not participants:
            return []
        reb_type = (
            "offensive_rebound"
            if ("offensive" in type_text or "offensive" in text)
            else "defensive_rebound"
        )
        return [_make_event(eid, reb_type, team_id, participants[0])]

    # 7. Turnovers & Steals
    if "turnover" in type_text or "turnover" in text:
        if not participants:
            return []
        has_steal_text = (
            "steal" in type_text or "steal" in text or "steals" in text
        )
        is_live_ball = has_steal_text or any(
            kw in type_text or kw in text
            for kw in ("bad pass", "lost ball")
        )
        to_type = "turnover_live_ball" if is_live_ball else "turnover_dead_ball"
        events = [_make_event(eid, to_type, team_id, participants[0])]
        if has_steal_text and len(participants) >= 2 and participants[1] != participants[0]:
            stealer_id = participants[1]
            stealer_team = ath_team.get(stealer_id, opposing_team_id)
            if stealer_team == team_id and opposing_team_id:
                stealer_team = opposing_team_id
            events.append(
                _make_event(
                    f"{eid}:steal",
                    "steal",
                    stealer_team,
                    stealer_id,
                    None,
                )
            )
        return events

    if "steal" in type_text or "steals" in text:
        if not participants:
            return []
        return [_make_event(eid, "steal", team_id, participants[0])]

    # 8. Standalone block (rare, when not attached to a missed shot)
    if "block" in type_text:
        if not participants:
            return []
        return [_make_event(eid, "block", team_id, participants[0], with_coords=True)]

    # 9. Fouls & Charges Drawn
    if "foul" in type_text or "foul" in text:
        if "flagrant" in type_text or "flagrant" in text or "technical" in type_text or "technical" in text:
            if not participants:
                return []
            return [_make_event(eid, "foul_flagrant_tech", team_id, participants[0])]

        if "shooting" in type_text or "shooting" in text:
            if not participants:
                return []
            fouled_id = participants[1] if len(participants) >= 2 else None
            return [_make_event(eid, "foul_shooting", team_id, participants[0], fouled_id)]

        if "offensive" in type_text or "offensive foul" in text or "charge" in type_text or "charge" in text:
            if len(participants) >= 2 and participants[1] != participants[0]:
                drawer_id = participants[1]
                drawer_team = ath_team.get(drawer_id, opposing_team_id)
                if drawer_team == team_id and opposing_team_id:
                    drawer_team = opposing_team_id
                return [
                    _make_event(
                        f"{eid}:charge_drawn",
                        "charge_drawn",
                        drawer_team,
                        drawer_id,
                        participants[0],
                    )
                ]
            if len(participants) == 1 and "charge" in text and "draw" in text:
                return [_make_event(eid, "charge_drawn", team_id, participants[0])]
            return []

        if not participants:
            return []
        fouled_id = (
            participants[1]
            if len(participants) >= 2 and participants[1] != participants[0]
            else None
        )
        return [_make_event(eid, "foul_personal", team_id, participants[0], fouled_id)]

    if "charge" in type_text or "charge drawn" in text:
        if not participants:
            return []
        return [_make_event(eid, "charge_drawn", team_id, participants[0])]

    return []


def hydrate_nba_match_from_summary(
    match_id: str,
    summary: dict,
    registry: Any = None,
) -> dict:
    """Initialize an NBA match from an ESPN summary, replay plays, and return snapshot."""
    home_lineup, away_lineup, meta = build_nba_lineups_from_summary(summary)
    home_team_id = meta["home_team_id"]
    away_team_id = meta["away_team_id"]
    athlete_to_team = meta["athlete_to_team"]

    raw_plays = summary.get("plays") or []
    ordered_plays: list[tuple[float, int, dict]] = []
    for idx, play in enumerate(raw_plays):
        if not isinstance(play, dict):
            continue
        p_num = _safe_int((play.get("period") or {}).get("number"), default=1)
        c_disp = (play.get("clock") or {}).get("displayValue")
        ordered_plays.append((espn_nba_clock_to_minute(p_num, c_disp), idx, play))
    ordered_plays.sort(key=lambda item: (item[0], item[1]))

    normalized_stream: list[NormalizedEvent] = []
    has_sub_events = False
    latest_clock = 0.0
    latest_home_score = 0
    latest_away_score = 0

    for _, _, play in ordered_plays:
        events = espn_nba_play_to_events(
            play,
            match_id=match_id,
            home_team_id=home_team_id,
            away_team_id=away_team_id,
            athlete_to_team=athlete_to_team,
        )
        for ev in events:
            if ev.event_type in ("sub_in", "sub_out"):
                has_sub_events = True
            if ev.clock_minute > latest_clock:
                latest_clock = ev.clock_minute
            latest_home_score = ev.score_home
            latest_away_score = ev.score_away
            normalized_stream.append(ev)

    # Register any play participant IDs missing from boxscore.players as bench DEFAULT players.
    known_ids: set[str] = {
        p["player_id"] for p in home_lineup + away_lineup if p.get("player_id")
    }

    def _ensure_player(pid: Optional[str], tid: str, is_home: bool) -> None:
        if not pid or pid in known_ids:
            return
        known_ids.add(pid)
        resolved_tid = athlete_to_team.get(pid) or tid
        if not resolved_tid:
            resolved_tid = home_team_id if is_home else away_team_id
        athlete_to_team[pid] = resolved_tid
        target_home = (
            resolved_tid == home_team_id
            if resolved_tid in (home_team_id, away_team_id)
            else is_home
        )
        entry = {
            "player_id": pid,
            "name": meta["athlete_names"].get(pid, f"Player {pid}"),
            "team_id": resolved_tid,
            "role": "DEFAULT",
            "starter": False,
            "minutes_boxscore": 0.0,
            "did_not_play": False,
        }
        if target_home:
            home_lineup.append(entry)
        else:
            away_lineup.append(entry)

    for ev in normalized_stream:
        _ensure_player(ev.primary_player_id, ev.team_id, ev.is_home_team)
        if ev.secondary_player_id:
            if ev.event_type in ("foul_shooting", "foul_personal"):
                sec_is_home = not ev.is_home_team
                sec_tid = away_team_id if ev.is_home_team else home_team_id
            else:
                sec_is_home = ev.is_home_team
                sec_tid = ev.team_id
            _ensure_player(ev.secondary_player_id, sec_tid, sec_is_home)

    profile = load_profile("basketball")
    if registry is None:
        engine = MatchRatingEngine(
            match_id=str(match_id),
            sport="basketball",
            home_lineup=home_lineup,
            away_lineup=away_lineup,
            profile_dict=profile,
            home_team_id=home_team_id or None,
            away_team_id=away_team_id or None,
        )
    else:
        engine = registry.init_match(
            match_id=str(match_id),
            sport="basketball",
            home_lineup=home_lineup,
            away_lineup=away_lineup,
            profile_dict=profile,
            home_team_id=home_team_id or None,
            away_team_id=away_team_id or None,
        )

    max_box_min = max(
        (p.get("minutes_boxscore", 0.0) for p in home_lineup + away_lineup),
        default=0.0,
    )
    final_clock = max(latest_clock, meta.get("final_clock_minute", 0.0))
    if not has_sub_events and max_box_min > 0.0:
        final_clock = max(final_clock, max_box_min)

    # If plays had no substitutions but boxscore minutes are available, synthesize
    # sub_in / sub_out events so active minutes match the boxscore accurately.
    if not has_sub_events and max_box_min > 0.0:
        synthetic_subs: list[NormalizedEvent] = []
        is_final = bool(meta.get("is_final"))
        for player in home_lineup + away_lineup:
            pid = player["player_id"]
            tid = player["team_id"]
            is_home = tid == home_team_id
            box_min = float(player.get("minutes_boxscore", 0.0) or 0.0)
            is_starter = bool(player.get("starter", False))

            if is_starter:
                if box_min == 0.0 and is_final:
                    synthetic_subs.append(
                        NormalizedEvent(
                            event_id=f"{match_id}:sync_sub_out:{pid}",
                            match_id=str(match_id),
                            sport="basketball",
                            clock_minute=0.0,
                            event_type="sub_out",
                            team_id=tid,
                            primary_player_id=pid,
                            score_home=0,
                            score_away=0,
                            is_home_team=is_home,
                            label="Boxscore minutes sync",
                        )
                    )
                elif 0.0 < box_min < final_clock:
                    if not is_final and box_min >= final_clock - 1.5:
                        continue
                    synthetic_subs.append(
                        NormalizedEvent(
                            event_id=f"{match_id}:sync_sub_out:{pid}",
                            match_id=str(match_id),
                            sport="basketball",
                            clock_minute=box_min,
                            event_type="sub_out",
                            team_id=tid,
                            primary_player_id=pid,
                            score_home=latest_home_score,
                            score_away=latest_away_score,
                            is_home_team=is_home,
                            label="Boxscore minutes sync",
                        )
                    )
            elif box_min > 0.0:
                synthetic_subs.append(
                    NormalizedEvent(
                        event_id=f"{match_id}:sync_sub_in:{pid}",
                        match_id=str(match_id),
                        sport="basketball",
                        clock_minute=0.0,
                        event_type="sub_in",
                        team_id=tid,
                        primary_player_id=pid,
                        score_home=0,
                        score_away=0,
                        is_home_team=is_home,
                        label="Boxscore minutes sync",
                    )
                )
                if box_min < final_clock:
                    synthetic_subs.append(
                        NormalizedEvent(
                            event_id=f"{match_id}:sync_sub_out:{pid}",
                            match_id=str(match_id),
                            sport="basketball",
                            clock_minute=box_min,
                            event_type="sub_out",
                            team_id=tid,
                            primary_player_id=pid,
                            score_home=latest_home_score,
                            score_away=latest_away_score,
                            is_home_team=is_home,
                            label="Boxscore minutes sync",
                        )
                    )

        # Merge synthetic subs with play events chronologically before emitting.
        combined = [
            (ev.clock_minute, 0 if ev.event_type == "sub_in" else 1, idx, ev)
            for idx, ev in enumerate(synthetic_subs + normalized_stream)
        ]
        combined.sort(key=lambda item: (item[0], item[1], item[2]))
        for _, _, _, ev in combined:
            engine.process_event(ev)
    else:
        for ev in normalized_stream:
            engine.process_event(ev)

    if final_clock > 0.0:
        engine.process_event(
            NormalizedEvent(
                event_id=f"{match_id}:final_clock_tick",
                match_id=str(match_id),
                sport="basketball",
                clock_minute=final_clock,
                event_type="clock_tick",
                team_id=home_team_id,
                score_home=latest_home_score,
                score_away=latest_away_score,
                is_home_team=True,
                label="Final clock sync",
            )
        )

    return engine.get_snapshot()


# ---------------------------------------------------------------------------
# Football Adapter (Coordinate-rich + Event-only + xG + VAR edits/deletions)
# ---------------------------------------------------------------------------


def normalize_football_role(raw_pos: str | None) -> str:
    """Normalize raw football position strings into GK, DEF, MID, FWD, or DEFAULT."""
    if not raw_pos:
        return "DEFAULT"
    cleaned = str(raw_pos).strip().upper()
    if not cleaned:
        return "DEFAULT"
    if cleaned in _FOOTBALL_ROLE_MAP:
        return _FOOTBALL_ROLE_MAP[cleaned]
    for sep in ("/", "-", ","):
        if sep in cleaned:
            first = cleaned.split(sep, 1)[0].strip()
            if first in _FOOTBALL_ROLE_MAP:
                return _FOOTBALL_ROLE_MAP[first]
    return "DEFAULT"


def _parse_football_clock_minute(raw_event: dict[str, Any]) -> float:
    if raw_event.get("clock_minute") is not None:
        val = _safe_float(raw_event.get("clock_minute"))
        if val is not None:
            return round(max(0.0, val), 4)

    if raw_event.get("minute") is not None:
        mins = _safe_float(raw_event.get("minute")) or 0.0
        secs = _safe_float(raw_event.get("second")) or 0.0
        stoppage = _safe_float(raw_event.get("stoppage_minute")) or 0.0
        return round(max(0.0, mins + stoppage + secs / 60.0), 4)

    clock = raw_event.get("clock")
    if isinstance(clock, dict):
        disp = clock.get("displayValue")
        if disp:
            parsed = _parse_football_clock_string(str(disp))
            if parsed is not None:
                return parsed
        val_sec = _safe_float(clock.get("value"))
        if val_sec is not None:
            return round(max(0.0, val_sec / 60.0), 4)
    elif clock is not None:
        if isinstance(clock, (int, float)):
            return round(max(0.0, float(clock)), 4)
        parsed = _parse_football_clock_string(str(clock))
        if parsed is not None:
            return parsed

    return 0.0


def _parse_football_clock_string(text: str) -> Optional[float]:
    cleaned = text.strip().replace("'", "")
    if not cleaned:
        return None
    # Stoppage time format: "45+2" or "90+4"
    stop_match = re.match(r"^(\d+(?:\.\d+)?)\s*\+\s*(\d+(?:\.\d+)?)$", cleaned)
    if stop_match:
        base = float(stop_match.group(1))
        extra = float(stop_match.group(2))
        return round(max(0.0, base + extra), 4)
    if ":" in cleaned:
        parts = cleaned.split(":", 1)
        mins = _safe_float(parts[0])
        secs = _safe_float(parts[1])
        if mins is not None and secs is not None:
            return round(max(0.0, mins + secs / 60.0), 4)
    val = _safe_float(cleaned)
    return round(max(0.0, val), 4) if val is not None else None


def _normalize_football_xy(
    x_val: Any,
    y_val: Any,
    source: str = "",
) -> tuple[Optional[float], Optional[float]]:
    x = _safe_float(x_val)
    y = _safe_float(y_val)
    if x is None or y is None:
        return None, None
    if x < -10.0 or y < -10.0 or x > 130.0 or y > 130.0:
        return None, None
    if "statsbomb" in source or x > 100.0 or y > 100.0:
        x = (x / 120.0) * 100.0
        y = (y / 80.0) * 100.0
    return round(max(0.0, min(100.0, x)), 2), round(max(0.0, min(100.0, y)), 2)


def _extract_football_coords(
    raw_event: dict[str, Any],
) -> tuple[Optional[float], Optional[float], Optional[float], Optional[float]]:
    source = str(raw_event.get("source") or raw_event.get("coord_scale") or "").lower()

    x_start_raw = raw_event.get("x_start")
    y_start_raw = raw_event.get("y_start")
    if x_start_raw is None and y_start_raw is None:
        if "x" in raw_event and "y" in raw_event:
            x_start_raw = raw_event.get("x")
            y_start_raw = raw_event.get("y")
        elif isinstance(raw_event.get("location"), (list, tuple)) and len(raw_event["location"]) >= 2:
            x_start_raw, y_start_raw = raw_event["location"][0], raw_event["location"][1]
        elif isinstance(raw_event.get("coordinate"), dict):
            x_start_raw = raw_event["coordinate"].get("x")
            y_start_raw = raw_event["coordinate"].get("y")

    x_end_raw = raw_event.get("x_end")
    y_end_raw = raw_event.get("y_end")
    if x_end_raw is None and y_end_raw is None:
        if "end_x" in raw_event and "end_y" in raw_event:
            x_end_raw = raw_event.get("end_x")
            y_end_raw = raw_event.get("end_y")
        elif "x2" in raw_event and "y2" in raw_event:
            x_end_raw = raw_event.get("x2")
            y_end_raw = raw_event.get("y2")
        else:
            for sub_key in ("pass", "shot", "carry"):
                sub = raw_event.get(sub_key)
                if isinstance(sub, dict) and isinstance(sub.get("end_location"), (list, tuple)):
                    if len(sub["end_location"]) >= 2:
                        x_end_raw, y_end_raw = sub["end_location"][0], sub["end_location"][1]
                        break

    xs, ys = _normalize_football_xy(x_start_raw, y_start_raw, source=source)
    xe, ye = _normalize_football_xy(x_end_raw, y_end_raw, source=source)
    return xs, ys, xe, ye


def _extract_football_xg(raw_event: dict[str, Any]) -> Optional[float]:
    for key in ("xg", "xG", "expected_goals"):
        if raw_event.get(key) is not None:
            val = _safe_float(raw_event.get(key))
            if val is not None:
                return round(max(0.0, min(1.0, val)), 4)
    shot = raw_event.get("shot")
    if isinstance(shot, dict):
        for key in ("statsbomb_xg", "xg", "expected_goals"):
            if shot.get(key) is not None:
                val = _safe_float(shot.get(key))
                if val is not None:
                    return round(max(0.0, min(1.0, val)), 4)
    return None


def _map_football_event_type(
    raw_event: dict[str, Any],
    xg: Optional[float],
    x_start: Optional[float],
    secondary_player_id: Optional[str],
) -> Optional[str]:
    raw_type_field = raw_event.get("event_type") or raw_event.get("type")
    if isinstance(raw_type_field, dict):
        raw_type_str = str(raw_type_field.get("text") or raw_type_field.get("name") or "")
    else:
        raw_type_str = str(raw_type_field or "")
    norm_type = raw_type_str.strip().lower().replace("-", "_").replace(" ", "_")

    if norm_type in _CANONICAL_FOOTBALL_EVENTS:
        return norm_type

    text = str(raw_event.get("text") or raw_event.get("label") or "").strip().lower()
    combined = f"{raw_type_str.lower()} {text}".strip()

    if norm_type in ("end_period", "period_end", "half_time", "full_time") or any(
        k in combined for k in ("end of first half", "end of second half", "full time", "halftime")
    ):
        return "clock_tick"

    if raw_event.get("redCard") or "red card" in combined or norm_type in ("red_card", "second_yellow", "sending_off"):
        return "red_card"
    if raw_event.get("yellowCard") or "yellow card" in combined or norm_type in ("yellow_card", "caution", "booking"):
        return "yellow_card"

    if raw_event.get("ownGoal") or "own goal" in combined:
        return "own_goal"

    is_penalty = bool(raw_event.get("penaltyKick") or "penalty" in combined)
    if is_penalty:
        if "conced" in combined:
            return "penalty_conceded"
        if "won" in combined or "earned" in combined:
            return "penalty_won"
        if raw_event.get("scoringPlay") or "goal" in combined or "scored" in combined:
            return "penalty_goal"
        if "miss" in combined or "saved" in combined:
            return "penalty_missed"

    if raw_event.get("scoringPlay") or norm_type in ("goal", "goal_scored") or "goal!" in text:
        return "goal"

    if norm_type in ("big_chance_created", "big_chance"):
        return "big_chance_created"
    if norm_type in ("big_chance_missed",):
        return "big_chance_missed"
    if norm_type in ("key_pass", "chance_created"):
        return "key_pass"
    if norm_type in ("progressive_pass",):
        return "progressive_pass"

    if "error" in combined and "goal" in combined:
        return "error_leading_to_goal"
    if "error" in combined and "shot" in combined:
        return "error_leading_to_shot"

    if "goal line clearance" in combined or "clearance off the line" in combined:
        return "clearance_goal_line"
    if "last man tackle" in combined:
        return "last_man_tackle"
    if "tackle" in combined and "miss" not in combined:
        return "tackle_won"
    if "interception" in combined:
        if x_start is not None and x_start >= 60.0:
            return "interception_high_value"
        return "interception"
    if "recovery" in combined:
        return "ball_recovery"
    if "dribble" in combined or "take_on" in norm_type:
        return "successful_dribble"
    if norm_type in ("dispossessed", "turnover", "turnover_midfield") or "dispossessed" in combined:
        return "turnover_midfield"

    if "save" in combined and not raw_event.get("shootingPlay"):
        if "inside box" in combined or "close range" in combined:
            return "save_inside_box"
        return "save_routine"

    if raw_event.get("shootingPlay") or norm_type in (
        "shot",
        "attempt_saved",
        "shot_saved",
        "shot_missed",
        "shot_off_target",
        "miss",
        "missed_shot",
    ):
        if "saved" in combined or norm_type in ("attempt_saved", "shot_saved"):
            return "shot_on_target_saved"
        if "big chance" in combined or "big_chance" in combined or (xg is not None and xg >= 0.30):
            return "big_chance_missed"
        if secondary_player_id is not None:
            return "shot_on_target_saved"
        return "shot_missed"

    return None


def football_event_to_events(
    raw_event: dict,
    match_id: str,
    home_team_id: str,
    away_team_id: str,
) -> list[NormalizedEvent]:
    """Convert a generic, Opta/StatsBomb, or ESPN football event into NormalizedEvents."""
    if not isinstance(raw_event, dict):
        return []

    home_id = str(home_team_id or "")
    away_id = str(away_team_id or "")

    raw_eid = raw_event.get("event_id") or raw_event.get("id") or raw_event.get("sequenceNumber")
    clock_minute = _parse_football_clock_minute(raw_event)
    eid = (
        str(raw_eid).strip()
        if raw_eid is not None and str(raw_eid).strip()
        else f"{match_id}:{clock_minute}"
    )

    action_raw = str(raw_event.get("action") or "").strip().lower()
    if (
        action_raw == "delete"
        or raw_event.get("deleted") is True
        or raw_event.get("is_deleted") is True
        or raw_event.get("cancelled") is True
        or raw_event.get("overturned") is True
        or raw_event.get("var_disallowed") is True
    ):
        action = "delete"
    elif (
        action_raw == "update"
        or raw_event.get("updated") is True
        or raw_event.get("modified") is True
        or raw_event.get("var_modified") is True
    ):
        action = "update"
    else:
        action = "add"

    raw_team = raw_event.get("team_id")
    if raw_team is None and isinstance(raw_event.get("team"), dict):
        raw_team = raw_event["team"].get("id")
    team_id = str(raw_team).strip() if raw_team is not None else home_id
    if not team_id:
        team_id = home_id

    if "is_home_team" in raw_event and raw_event["is_home_team"] is not None:
        is_home_team = bool(raw_event["is_home_team"])
    else:
        is_home_team = team_id == home_id if home_id else True

    score_home = _safe_int(raw_event.get("score_home", raw_event.get("homeScore")), default=0)
    score_away = _safe_int(raw_event.get("score_away", raw_event.get("awayScore")), default=0)

    participants = _extract_participant_ids(raw_event)
    primary_id = raw_event.get("primary_player_id") or raw_event.get("player_id")
    if primary_id is None and isinstance(raw_event.get("player"), dict):
        primary_id = raw_event["player"].get("id")
    if primary_id is None and participants:
        primary_id = participants[0]
    primary_str = str(primary_id).strip() if primary_id is not None and str(primary_id).strip() else None

    secondary_id = (
        raw_event.get("secondary_player_id")
        or raw_event.get("assist_player_id")
        or raw_event.get("assister_id")
        or raw_event.get("goalkeeper_id")
    )
    if secondary_id is None and isinstance(raw_event.get("assist_player"), dict):
        secondary_id = raw_event["assist_player"].get("id")
    if secondary_id is None and len(participants) >= 2:
        secondary_id = participants[1]
    secondary_str = (
        str(secondary_id).strip()
        if secondary_id is not None and str(secondary_id).strip()
        else None
    )

    xg = _extract_football_xg(raw_event)
    shot_ep = _safe_float(raw_event.get("shot_ep"))
    x_start, y_start, x_end, y_end = _extract_football_coords(raw_event)
    label = raw_event.get("label") or raw_event.get("text")
    if label is not None:
        label = str(label)

    # Check substitutions (combined player_in/player_out or single sub_in/sub_out)
    raw_type_obj = raw_event.get("event_type") or raw_event.get("type")
    if isinstance(raw_type_obj, dict):
        raw_type_str = str(raw_type_obj.get("text") or raw_type_obj.get("name") or "")
    else:
        raw_type_str = str(raw_type_obj or "")
    norm_type = raw_type_str.strip().lower().replace("-", "_").replace(" ", "_")

    player_in = raw_event.get("player_in") or raw_event.get("sub_in_player_id")
    player_out = raw_event.get("player_out") or raw_event.get("sub_out_player_id")
    if isinstance(player_in, dict):
        player_in = player_in.get("id")
    if isinstance(player_out, dict):
        player_out = player_out.get("id")

    is_combined_sub = (
        (player_in is not None or player_out is not None)
        or norm_type in ("substitution", "sub")
        or "substitution" in str(label or "").lower()
    )
    if is_combined_sub:
        in_id = str(player_in).strip() if player_in is not None else primary_str
        out_id = str(player_out).strip() if player_out is not None else secondary_str
        events: list[NormalizedEvent] = []
        if out_id:
            events.append(
                NormalizedEvent(
                    event_id=f"{eid}:sub_out",
                    match_id=str(match_id),
                    sport="football",
                    clock_minute=clock_minute,
                    event_type="sub_out",
                    team_id=team_id,
                    primary_player_id=out_id,
                    score_home=score_home,
                    score_away=score_away,
                    is_home_team=is_home_team,
                    action=action,  # type: ignore[arg-type]
                    label=label or "Substitution out",
                )
            )
        if in_id:
            events.append(
                NormalizedEvent(
                    event_id=f"{eid}:sub_in",
                    match_id=str(match_id),
                    sport="football",
                    clock_minute=clock_minute,
                    event_type="sub_in",
                    team_id=team_id,
                    primary_player_id=in_id,
                    secondary_player_id=out_id,
                    score_home=score_home,
                    score_away=score_away,
                    is_home_team=is_home_team,
                    action=action,  # type: ignore[arg-type]
                    label=label or "Substitution in",
                )
            )
        return events

    if norm_type == "sub_in" and primary_str and secondary_str:
        return [
            NormalizedEvent(
                event_id=f"{eid}:sub_out",
                match_id=str(match_id),
                sport="football",
                clock_minute=clock_minute,
                event_type="sub_out",
                team_id=team_id,
                primary_player_id=secondary_str,
                score_home=score_home,
                score_away=score_away,
                is_home_team=is_home_team,
                action=action,  # type: ignore[arg-type]
                label=label or "Substitution out",
            ),
            NormalizedEvent(
                event_id=f"{eid}:sub_in",
                match_id=str(match_id),
                sport="football",
                clock_minute=clock_minute,
                event_type="sub_in",
                team_id=team_id,
                primary_player_id=primary_str,
                secondary_player_id=secondary_str,
                score_home=score_home,
                score_away=score_away,
                is_home_team=is_home_team,
                action=action,  # type: ignore[arg-type]
                label=label or "Substitution in",
            ),
        ]

    mapped_type = _map_football_event_type(raw_event, xg, x_start, secondary_str)
    if mapped_type is None:
        if action in ("delete", "update"):
            mapped_type = norm_type or "goal"
        else:
            return []

    return [
        NormalizedEvent(
            event_id=eid,
            match_id=str(match_id),
            sport="football",
            clock_minute=clock_minute,
            event_type=mapped_type,
            team_id=team_id,
            primary_player_id=primary_str,
            secondary_player_id=secondary_str,
            score_home=score_home,
            score_away=score_away,
            is_home_team=is_home_team,
            xg=xg,
            shot_ep=shot_ep,
            x_start=x_start,
            y_start=y_start,
            x_end=x_end,
            y_end=y_end,
            action=action,  # type: ignore[arg-type]
            label=label or mapped_type,
        )
    ]


def to_normalized_events(
    raw_feed_event: dict,
    match_id: str = "",
    home_team_id: str = "",
    away_team_id: str = "",
    athlete_to_team: dict[str, str] | None = None,
) -> list[NormalizedEvent]:
    """Dispatch a raw vendor feed event to the appropriate sport adapter."""
    if isinstance(raw_feed_event, NormalizedEvent):
        return [raw_feed_event]
    if not isinstance(raw_feed_event, dict):
        return []

    sport = str(
        raw_feed_event.get("sport") or raw_feed_event.get("league") or ""
    ).strip().lower()
    m_id = str(match_id or raw_feed_event.get("match_id") or raw_feed_event.get("game_id") or "")
    h_id = str(home_team_id or raw_feed_event.get("home_team_id") or "")
    a_id = str(away_team_id or raw_feed_event.get("away_team_id") or "")

    if sport in ("basketball", "nba"):
        ev_type = str(raw_feed_event.get("event_type") or "").strip().lower()
        if ev_type in _CANONICAL_BASKETBALL_EVENTS:
            if raw_feed_event.get("clock_minute") is not None:
                clock_minute = float(raw_feed_event["clock_minute"])
            else:
                period_obj = raw_feed_event.get("period")
                p_num = (
                    _safe_int(period_obj.get("number"), default=1)
                    if isinstance(period_obj, dict)
                    else _safe_int(period_obj, default=1)
                )
                clock_obj = raw_feed_event.get("clock")
                c_disp = (
                    clock_obj.get("displayValue")
                    if isinstance(clock_obj, dict)
                    else clock_obj
                )
                clock_minute = espn_nba_clock_to_minute(p_num, c_disp)

            eid = str(
                raw_feed_event.get("event_id")
                or raw_feed_event.get("id")
                or raw_feed_event.get("sequenceNumber")
                or f"{m_id}:{clock_minute}"
            )
            raw_tid = raw_feed_event.get("team_id")
            if raw_tid is None and isinstance(raw_feed_event.get("team"), dict):
                raw_tid = raw_feed_event["team"].get("id")
            t_id = str(raw_tid) if raw_tid is not None and str(raw_tid) != "" else h_id
            is_home = (
                bool(raw_feed_event["is_home_team"])
                if "is_home_team" in raw_feed_event
                else (t_id == h_id if h_id else True)
            )
            action = str(raw_feed_event.get("action") or "add").lower()
            if action not in ("add", "update", "delete"):
                action = "add"
            return [
                NormalizedEvent(
                    event_id=eid,
                    match_id=m_id,
                    sport="basketball",
                    clock_minute=clock_minute,
                    event_type=ev_type,
                    team_id=t_id,
                    primary_player_id=raw_feed_event.get("primary_player_id"),
                    secondary_player_id=raw_feed_event.get("secondary_player_id"),
                    score_home=_safe_int(raw_feed_event.get("score_home")),
                    score_away=_safe_int(raw_feed_event.get("score_away")),
                    is_home_team=is_home,
                    shot_ep=_safe_float(raw_feed_event.get("shot_ep")),
                    x_start=_safe_float(raw_feed_event.get("x_start")),
                    y_start=_safe_float(raw_feed_event.get("y_start")),
                    x_end=_safe_float(raw_feed_event.get("x_end")),
                    y_end=_safe_float(raw_feed_event.get("y_end")),
                    action=action,  # type: ignore[arg-type]
                    label=raw_feed_event.get("label"),
                )
            ]
        return espn_nba_play_to_events(
            raw_feed_event,
            match_id=m_id,
            home_team_id=h_id,
            away_team_id=a_id,
            athlete_to_team=athlete_to_team,
        )

    if sport in ("football", "soccer", "epl", "ucl", "laliga", "bundesliga", "seriea", "mls"):
        return football_event_to_events(
            raw_feed_event,
            match_id=m_id,
            home_team_id=h_id,
            away_team_id=a_id,
        )

    if sport in ("nfl", "american_football"):
        return nfl_event_to_events(
            raw_feed_event,
            match_id=m_id,
            home_team_id=h_id,
            away_team_id=a_id,
            athlete_to_team=athlete_to_team,
        )

    if sport in ("ufc", "mma"):
        return ufc_event_to_events(
            raw_feed_event,
            match_id=m_id,
            red_corner_id=h_id,
            blue_corner_id=a_id,
        )

    raise ValueError(f"Unsupported or missing sport in raw_feed_event: {sport!r}")


# ---------------------------------------------------------------------------
# NFL Adapter (ESPN NFL Summary/Drives + Canonical EPA Events)
# ---------------------------------------------------------------------------


def normalize_nfl_role(raw_pos: str | None) -> str:
    """Normalize raw NFL positions into canonical nfl.json role buckets."""
    if not raw_pos:
        return "DEFAULT"
    cleaned = str(raw_pos).strip().upper()
    if not cleaned:
        return "DEFAULT"
    if cleaned in _NFL_ROLE_MAP:
        return _NFL_ROLE_MAP[cleaned]
    for sep in ("/", "-", ","):
        if sep in cleaned:
            first = cleaned.split(sep, 1)[0].strip()
            if first in _NFL_ROLE_MAP:
                return _NFL_ROLE_MAP[first]
    return "DEFAULT"


def espn_nfl_clock_to_minute(period: int, clock_display: str | None) -> float:
    """Convert ESPN NFL period + clock ('MM:SS' or 'SS.s') to elapsed minutes (Q=15, OT=10)."""
    return _period_clock_to_minute(period, clock_display, reg_periods=4, reg_len=15.0, ot_len=10.0)


def _register_nfl_name_aliases(
    name_to_id: dict[str, str],
    ambiguous_aliases: set[str],
    full_name: str,
    player_id: str,
) -> None:
    cleaned = re.sub(r"\s+", " ", full_name.strip())
    if not cleaned:
        return
    low = cleaned.lower()
    name_to_id[low] = player_id

    parts = [p for p in cleaned.split(" ") if p]
    suffixes = {"jr.", "jr", "sr.", "sr", "ii", "iii", "iv", "v"}
    core_parts = [p for p in parts if p.lower() not in suffixes]
    if len(core_parts) >= 2:
        first_initial = core_parts[0][0].lower()
        last_name = " ".join(core_parts[1:]).lower()
        for alias in (f"{first_initial}.{last_name}", f"{first_initial}. {last_name}"):
            if alias in ambiguous_aliases:
                continue
            existing = name_to_id.get(alias)
            if existing is not None and existing != player_id:
                name_to_id.pop(alias, None)
                ambiguous_aliases.add(alias)
            else:
                name_to_id[alias] = player_id


def build_nfl_lineups_from_summary(
    summary: dict,
) -> tuple[list[dict], list[dict], dict]:
    """Extract deduplicated NFL lineups, roles, name aliases, and metadata from ESPN summary."""
    header = summary.get("header") or {}
    competitions = header.get("competitions") or []
    comp = competitions[0] if competitions else {}
    competitors = comp.get("competitors") or []

    home_team_id = ""
    away_team_id = ""
    team_side_map: dict[str, str] = {}
    abbr_to_team_id: dict[str, str] = {}

    for c in competitors:
        team_info = c.get("team") or {}
        tid = team_info.get("id") if team_info.get("id") is not None else c.get("id")
        if tid is None:
            continue
        tid_str = str(tid).strip()
        side = str(c.get("homeAway") or "").strip().lower()
        abbr = str(team_info.get("abbreviation") or "").strip().upper()
        if abbr:
            abbr_to_team_id[abbr] = tid_str
        if side == "home":
            home_team_id = tid_str
            team_side_map[tid_str] = "home"
        elif side == "away":
            away_team_id = tid_str
            team_side_map[tid_str] = "away"

    boxscore_players = (summary.get("boxscore") or {}).get("players") or []
    if (not home_team_id or not away_team_id) and boxscore_players:
        for idx, team_box in enumerate(boxscore_players):
            team_info = team_box.get("team") or {}
            tid = team_info.get("id")
            if tid is None:
                continue
            tid_str = str(tid).strip()
            abbr = str(team_info.get("abbreviation") or "").strip().upper()
            if abbr:
                abbr_to_team_id.setdefault(abbr, tid_str)
            if tid_str in team_side_map:
                continue
            explicit_side = str(team_box.get("homeAway") or "").strip().lower()
            if explicit_side in ("home", "away"):
                team_side_map[tid_str] = explicit_side
            elif len(boxscore_players) == 2:
                team_side_map[tid_str] = "away" if idx == 0 else "home"
            elif not home_team_id:
                team_side_map[tid_str] = "home"
            else:
                team_side_map[tid_str] = "away"

            if team_side_map[tid_str] == "home" and not home_team_id:
                home_team_id = tid_str
            elif team_side_map[tid_str] == "away" and not away_team_id:
                away_team_id = tid_str

    players_by_side_and_id: dict[str, dict[str, dict]] = {"home": {}, "away": {}}
    athlete_to_team: dict[str, str] = {}
    athlete_names: dict[str, str] = {}
    name_to_id: dict[str, str] = {}
    ambiguous_aliases: set[str] = set()

    for idx, team_box in enumerate(boxscore_players):
        team_info = team_box.get("team") or {}
        t_id_raw = team_info.get("id")
        team_id = str(t_id_raw).strip() if t_id_raw is not None else ""
        side = team_side_map.get(team_id)
        if side is None:
            side = "away" if (idx == 0 and "away" not in team_side_map.values()) else "home"
            if team_id:
                team_side_map[team_id] = side
                if side == "home" and not home_team_id:
                    home_team_id = team_id
                elif side == "away" and not away_team_id:
                    away_team_id = team_id

        for cat in team_box.get("statistics") or []:
            if not isinstance(cat, dict):
                continue
            cat_name = str(cat.get("name") or "").strip().lower()
            cat_default_role = _NFL_CATEGORY_DEFAULT_ROLE.get(cat_name, "DEFAULT")

            for a_idx, ath_entry in enumerate(cat.get("athletes") or []):
                if not isinstance(ath_entry, dict):
                    continue
                athlete_info = ath_entry.get("athlete") or {}
                raw_pid = athlete_info.get("id")
                name = str(
                    athlete_info.get("displayName")
                    or athlete_info.get("shortName")
                    or "Unknown"
                )
                pid = (
                    str(raw_pid).strip()
                    if raw_pid is not None and str(raw_pid).strip()
                    else f"{team_id or side}-{cat_name}-{a_idx}"
                )

                raw_pos = athlete_info.get("position")
                if isinstance(raw_pos, dict):
                    pos_str = raw_pos.get("abbreviation") or raw_pos.get("name")
                else:
                    pos_str = raw_pos
                norm_role = normalize_nfl_role(pos_str)
                if norm_role == "DEFAULT":
                    norm_role = cat_default_role

                did_not_play = bool(ath_entry.get("didNotPlay", False))
                has_stats = bool(ath_entry.get("stats"))
                starter_flag = bool(ath_entry.get("starter", False))

                athlete_to_team[pid] = team_id
                athlete_names[pid] = name
                _register_nfl_name_aliases(name_to_id, ambiguous_aliases, name, pid)

                existing = players_by_side_and_id[side].get(pid)
                if existing is None:
                    players_by_side_and_id[side][pid] = {
                        "player_id": pid,
                        "name": name,
                        "team_id": team_id,
                        "role": norm_role,
                        "starter": starter_flag,
                        "did_not_play": did_not_play and not has_stats,
                        "has_stats": has_stats,
                    }
                else:
                    if _NFL_ROLE_PRIORITY.get(norm_role, 0) > _NFL_ROLE_PRIORITY.get(
                        existing["role"], 0
                    ):
                        existing["role"] = norm_role
                    existing["starter"] = existing["starter"] or starter_flag
                    existing["has_stats"] = existing["has_stats"] or has_stats
                    if has_stats:
                        existing["did_not_play"] = False

    home_lineup = list(players_by_side_and_id["home"].values())
    away_lineup = list(players_by_side_and_id["away"].values())

    status_obj = comp.get("status") or header.get("status") or summary.get("status") or {}
    status_type = status_obj.get("type") or {}
    status_name = str(status_type.get("name") or "").upper()
    is_final = bool(
        status_type.get("completed")
        or status_type.get("state") == "post"
        or "FINAL" in status_name
    )

    status_period = _safe_int(status_obj.get("period"), default=0)
    status_clock_str = status_obj.get("displayClock")
    status_clock_min = 0.0
    if status_period >= 1:
        if is_final and not status_clock_str:
            status_clock_min = espn_nfl_clock_to_minute(status_period, "0:00")
        else:
            status_clock_min = espn_nfl_clock_to_minute(status_period, status_clock_str)

    max_play_clock = 0.0
    for play in _collect_nfl_raw_plays(summary):
        p_num = _safe_int((play.get("period") or {}).get("number"), default=1)
        c_disp = (play.get("clock") or {}).get("displayValue")
        m = espn_nfl_clock_to_minute(p_num, c_disp)
        if m > max_play_clock:
            max_play_clock = m

    final_clock_minute = max(status_clock_min, max_play_clock)

    meta = {
        "home_team_id": home_team_id,
        "away_team_id": away_team_id,
        "abbr_to_team_id": abbr_to_team_id,
        "athlete_to_team": athlete_to_team,
        "athlete_names": athlete_names,
        "name_to_id": name_to_id,
        "final_clock_minute": final_clock_minute,
        "is_final": is_final,
    }
    return home_lineup, away_lineup, meta


def _collect_nfl_raw_plays(summary: dict[str, Any]) -> list[dict[str, Any]]:
    collected: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    def _add_play(play: Any) -> None:
        if not isinstance(play, dict):
            return
        raw_id = play.get("id")
        if raw_id is not None and str(raw_id).strip():
            pid = str(raw_id).strip()
            if pid in seen_ids:
                return
            seen_ids.add(pid)
        collected.append(play)

    drives = summary.get("drives")
    if isinstance(drives, dict):
        for dr in drives.get("previous") or []:
            if isinstance(dr, dict):
                dr_team = dr.get("team")
                for pl in dr.get("plays") or []:
                    if isinstance(pl, dict):
                        if not pl.get("team") and dr_team:
                            pl = {**pl, "team": dr_team}
                        _add_play(pl)
        curr = drives.get("current")
        if isinstance(curr, dict):
            curr_team = curr.get("team")
            for pl in curr.get("plays") or []:
                if isinstance(pl, dict):
                    if not pl.get("team") and curr_team:
                        pl = {**pl, "team": curr_team}
                    _add_play(pl)

    for pl in summary.get("plays") or []:
        _add_play(pl)

    return collected


def _find_names_in_text(text: str, name_to_id: dict[str, str]) -> list[str]:
    if not text or not name_to_id:
        return []
    low = text.lower()
    matches: list[tuple[int, int, str]] = []
    # Match longest aliases first so "p. mahomes" takes precedence over shorter sub-keys.
    sorted_keys = sorted(name_to_id.keys(), key=len, reverse=True)
    occupied: list[tuple[int, int]] = []
    for key in sorted_keys:
        if not key:
            continue
        pattern = re.compile(r"(?<![a-z0-9])" + re.escape(key) + r"(?![a-z0-9])")
        for m in pattern.finditer(low):
            start, end = m.start(), m.end()
            if any(not (end <= s or start >= e) for s, e in occupied):
                continue
            occupied.append((start, end))
            matches.append((start, end, name_to_id[key]))
    matches.sort(key=lambda item: item[0])
    return [item[2] for item in matches]


def _is_nfl_first_down(play: dict[str, Any], text: str) -> bool:
    if "1st down" in text or "first down" in text:
        return True
    start = play.get("start") or {}
    dist = _safe_int(start.get("distance"), default=0)
    yards = _safe_int(play.get("statYardage", play.get("yards")), default=0)
    if dist > 0 and yards >= dist:
        return True
    end = play.get("end") or {}
    if start.get("down") and end.get("down") == 1 and yards > 0:
        return True
    return False


def espn_nfl_play_to_events(
    play: dict,
    match_id: str,
    home_team_id: str,
    away_team_id: str,
    athlete_to_team: dict[str, str] | None = None,
    name_to_id: dict[str, str] | None = None,
) -> list[NormalizedEvent]:
    """Map an ESPN NFL play dict into 0 or more NormalizedEvent instances."""
    if not isinstance(play, dict):
        return []

    home_id = str(home_team_id or "")
    away_id = str(away_team_id or "")
    ath_team = athlete_to_team or {}
    name_map = {str(k).lower(): str(v) for k, v in (name_to_id or {}).items() if k and v}

    raw_id = play.get("id") or play.get("sequenceNumber")
    period_num = _safe_int((play.get("period") or {}).get("number"), default=1)
    clock_display = (play.get("clock") or {}).get("displayValue")
    clock_minute = espn_nfl_clock_to_minute(period_num, clock_display)
    eid = (
        str(raw_id).strip()
        if raw_id is not None and str(raw_id).strip()
        else f"{match_id}:q{period_num}:{clock_minute}"
    )

    type_text = str((play.get("type") or {}).get("text") or "").strip().lower()
    raw_text = str(play.get("text") or "").strip()
    text = raw_text.lower()

    action_raw = str(play.get("action") or "").strip().lower()
    if play.get("deleted") is True:
        action = "delete"
    elif action_raw in ("add", "update", "delete"):
        action = action_raw
    else:
        action = "add"

    score_home = _safe_int(play.get("homeScore", play.get("score_home")), default=0)
    score_away = _safe_int(play.get("awayScore", play.get("score_away")), default=0)

    participants = _extract_participant_ids(play)
    text_names = _find_names_in_text(raw_text, name_map)
    ordered_players = list(participants)
    for pid in text_names:
        if pid not in ordered_players:
            ordered_players.append(pid)

    raw_team_id = (play.get("team") or {}).get("id")
    team_id = str(raw_team_id).strip() if raw_team_id is not None else ""
    if not team_id and ordered_players:
        team_id = ath_team.get(ordered_players[0], "")
    if not team_id:
        team_id = home_id

    is_home, opposing_team_id = _resolve_team_side(team_id, home_id, away_id)
    label = raw_text or type_text or None

    down = _safe_int((play.get("start") or {}).get("down"), default=0)
    yards = _safe_int(play.get("statYardage", play.get("yards")), default=0)
    is_scoring = bool(play.get("scoringPlay", False))

    def _make_ev(
        event_id: str,
        event_type: str,
        ev_team_id: str,
        primary_id: Optional[str] = None,
        secondary_id: Optional[str] = None,
    ) -> NormalizedEvent:
        ev_is_home = ev_team_id == home_id if ev_team_id in (home_id, away_id) else is_home
        return NormalizedEvent(
            event_id=event_id,
            match_id=str(match_id),
            sport="nfl",
            clock_minute=clock_minute,
            event_type=event_type,
            team_id=ev_team_id,
            primary_player_id=primary_id,
            secondary_player_id=secondary_id,
            score_home=score_home,
            score_away=score_away,
            is_home_team=ev_is_home,
            action=action,  # type: ignore[arg-type]
            label=label or event_type,
        )

    def _resolve_players_by_team(
        target_team: str,
        candidates: list[str],
    ) -> list[str]:
        return [pid for pid in candidates if ath_team.get(pid) == target_team]

    def _segment_players(marker: str) -> tuple[list[str], list[str]]:
        idx = text.find(marker)
        if idx == -1:
            return ordered_players, []
        before_ids = _find_names_in_text(raw_text[:idx], name_map)
        after_ids = _find_names_in_text(raw_text[idx + len(marker) :], name_map)
        if not before_ids and participants:
            before_ids = participants[:1]
        if not after_ids and len(participants) >= 2:
            after_ids = participants[1:]
        return before_ids, after_ids

    # 1. Period markers & administrative events
    if any(m in type_text or m in text for m in ("end of", "end period", "end quarter", "end of game")):
        return [_make_ev(eid, "clock_tick", team_id)]

    if any(
        skip in type_text or skip in text
        for skip in ("timeout", "two-minute warning", "officials", "coin toss")
    ):
        return []

    # 2. Two-point conversions
    if "two-point" in type_text or "two-point" in text or "2-pt" in text or "2pt" in text:
        if is_scoring or "succeeds" in text or "is good" in text or "converted" in text:
            p0 = ordered_players[0] if ordered_players else None
            p1 = ordered_players[1] if ("pass" in text and len(ordered_players) >= 2) else None
            return [_make_ev(eid, "two_pt_conversion_good", team_id, p0, p1)]
        return []

    # 3. Penalties
    if "penalty" in type_text or "penalty" in text:
        if "declined" in text or "offsetting" in text:
            return []
        pen_yards = yards
        ym = re.search(r"(\d+)\s+yards?", text)
        if ym and pen_yards <= 0:
            pen_yards = int(ym.group(1))
        is_dpi = "defensive pass interference" in text or ("pass interference" in text and "offensive" not in text)
        is_major = (
            pen_yards >= 15
            or any(
                kw in text
                for kw in (
                    "personal foul",
                    "unsportsmanlike",
                    "roughing",
                    "targeting",
                    "unnecessary roughness",
                    "face mask",
                    "facemask",
                    "horse collar",
                )
            )
        )
        _, after_pen = _segment_players("penalty on")
        pen_player = after_pen[0] if after_pen else (ordered_players[0] if ordered_players else None)
        pen_team = ath_team.get(pen_player, team_id) if pen_player else team_id
        pen_opp = away_id if pen_team == home_id else home_id

        events: list[NormalizedEvent] = []
        if pen_player or "no play" in text or "penalty" in type_text:
            events.append(
                _make_ev(
                    eid,
                    "penalty_major" if is_major else "penalty_minor",
                    pen_team,
                    pen_player,
                )
            )
        if is_dpi:
            off_candidates = _resolve_players_by_team(pen_opp, ordered_players)
            drawn_pid = off_candidates[0] if off_candidates else (
                ordered_players[0] if ordered_players and ordered_players[0] != pen_player else None
            )
            events.append(_make_ev(f"{eid}:dpi", "penalty_drawn_dpi", pen_opp, drawn_pid))
        if "no play" in text or "penalty" in type_text:
            return events

    # 4. Extra point & Field goal
    if "extra point" in type_text or "extra point" in text:
        kicker_id = ordered_players[0] if ordered_players else None
        if "blocked" in text or "block" in type_text:
            blocker = ordered_players[1] if len(ordered_players) >= 2 else None
            return [
                _make_ev(eid, "xp_missed", team_id, kicker_id),
                _make_ev(f"{eid}:blk", "kick_blocked", opposing_team_id, blocker),
            ]
        if is_scoring or "is good" in text or ("good" in text and "no good" not in text):
            return [_make_ev(eid, "xp_made", team_id, kicker_id)]
        return [_make_ev(eid, "xp_missed", team_id, kicker_id)]

    if "field goal" in type_text or "field goal" in text:
        kicker_id = ordered_players[0] if ordered_players else None
        if "blocked" in text or "block" in type_text:
            blocker = ordered_players[1] if len(ordered_players) >= 2 else None
            return [
                _make_ev(eid, "fg_missed", team_id, kicker_id),
                _make_ev(f"{eid}:blk", "kick_blocked", opposing_team_id, blocker),
            ]
        if is_scoring or "is good" in text or ("good" in text and "no good" not in text):
            fg_m = re.search(r"(\d+)\s*-?\s*yard", text)
            fg_dist = int(fg_m.group(1)) if fg_m else yards
            fg_type = "fg_made_long" if fg_dist >= 45 else "fg_made_short"
            return [_make_ev(eid, fg_type, team_id, kicker_id)]
        return [_make_ev(eid, "fg_missed", team_id, kicker_id)]

    # 5. Punt & Kickoff
    if "punt" in type_text or "punts" in text:
        punter_id = ordered_players[0] if ordered_players else None
        if "blocked" in text or "block" in type_text:
            blocker = ordered_players[1] if len(ordered_players) >= 2 else None
            return [_make_ev(f"{eid}:blk", "kick_blocked", opposing_team_id, blocker)]
        if is_scoring or "touchdown" in text:
            opp_players = _resolve_players_by_team(opposing_team_id, ordered_players)
            ret_id = opp_players[0] if opp_players else (ordered_players[1] if len(ordered_players) >= 2 else None)
            return [_make_ev(eid, "return_td", opposing_team_id, ret_id)]
        end_yl = _safe_int((play.get("end") or {}).get("yardLine"), default=99)
        to_m = re.search(r"\bto\s+[a-z]{2,4}\s+(\d+)\b", text)
        if to_m:
            end_yl = int(to_m.group(1))
        if "touchback" not in text and end_yl <= 20 and (
            "downed" in text or "fair catch" in text or "out of bounds" in text
        ):
            return [_make_ev(eid, "punt_inside_20", team_id, punter_id)]
        return []

    if "kickoff" in type_text or "kicks" in text:
        if is_scoring or "touchdown" in text:
            opp_players = _resolve_players_by_team(opposing_team_id, ordered_players)
            ret_id = opp_players[0] if opp_players else (ordered_players[1] if len(ordered_players) >= 2 else None)
            return [_make_ev(eid, "return_td", opposing_team_id, ret_id)]
        return []

    # 6. Safety
    if "safety" in type_text or ("safety" in text and is_scoring):
        opp_players = _resolve_players_by_team(opposing_team_id, ordered_players)
        def_id = opp_players[0] if opp_players else (ordered_players[1] if len(ordered_players) >= 2 else None)
        return [_make_ev(eid, "safety_scored_def", opposing_team_id, def_id)]

    def _fumble_events(carrier_id: Optional[str]) -> list[NormalizedEvent]:
        if "fumble" not in type_text and "fumble" not in text and "fumbles" not in text:
            return []
        _, after_fumble = _segment_players("fumble")
        _, after_rec = _segment_players("recovered by")
        opp_after = _resolve_players_by_team(opposing_team_id, after_fumble + after_rec)
        is_lost = (
            "opponent" in type_text
            or bool(opp_after)
            or (
                after_rec
                and ath_team.get(after_rec[0]) == opposing_team_id
            )
            or "lost" in text
        )
        if is_lost:
            forcer_id = opp_after[0] if opp_after else (after_rec[0] if after_rec else None)
            rec_id = after_rec[0] if after_rec else None
            sec_id = rec_id if rec_id and rec_id != forcer_id else None
            out = [
                _make_ev(f"{eid}:fum_lost", "fumble_lost", team_id, carrier_id),
                _make_ev(
                    f"{eid}:ff_rec",
                    "forced_fumble_recovered",
                    opposing_team_id,
                    forcer_id,
                    sec_id,
                ),
            ]
            if is_scoring or "touchdown" in text:
                out.append(
                    _make_ev(f"{eid}:ret_td", "return_td", opposing_team_id, rec_id or forcer_id)
                )
            return out
        return [_make_ev(f"{eid}:fum_off", "fumble_recovered_offense", team_id, carrier_id)]

    # 7. Sacks
    if "sack" in type_text or "sacked" in text:
        before_s, after_s = _segment_players("sacked")
        qb_id = before_s[0] if before_s else (ordered_players[0] if ordered_players else None)
        opp_defs = _resolve_players_by_team(opposing_team_id, after_s or ordered_players[1:])
        def1 = opp_defs[0] if opp_defs else (after_s[0] if after_s else (ordered_players[1] if len(ordered_players) >= 2 else None))
        def2 = opp_defs[1] if len(opp_defs) >= 2 else (after_s[1] if len(after_s) >= 2 else None)
        out = [
            _make_ev(eid, "sack_taken", team_id, qb_id),
            _make_ev(f"{eid}:sack", "sack_made", opposing_team_id, def1, def2),
        ]
        out.extend(_fumble_events(qb_id))
        return out

    # 8. Interceptions (including Pick-Six)
    if "interception" in type_text or "intercepted" in text:
        before_i, after_i = _segment_players("intercepted by")
        qb_id = before_i[0] if before_i else (ordered_players[0] if ordered_players else None)
        opp_ints = _resolve_players_by_team(opposing_team_id, after_i or ordered_players[1:])
        int_id = opp_ints[0] if opp_ints else (after_i[0] if after_i else (ordered_players[1] if len(ordered_players) >= 2 else None))
        def_type = "pick_six_scored" if (is_scoring or "touchdown" in text) else "interception_caught"
        return [
            _make_ev(eid, "interception_thrown", team_id, qb_id),
            _make_ev(f"{eid}:int", def_type, opposing_team_id, int_id),
        ]

    # 9. Passing plays
    if "pass" in type_text or " pass " in f" {text} ":
        qb_id = ordered_players[0] if ordered_players else None
        off_candidates = _resolve_players_by_team(team_id, ordered_players[1:])
        wr_id = off_candidates[0] if off_candidates else (ordered_players[1] if len(ordered_players) >= 2 else None)

        if "incomplete" in type_text or "incomplete" in text:
            events = []
            if "dropped" in text or "drops" in text:
                events.append(_make_ev(eid, "pass_dropped", team_id, wr_id or qb_id))
            else:
                inc_type = "pass_incompletion_3rd_down" if down == 3 else "pass_incompletion"
                events.append(_make_ev(eid, inc_type, team_id, qb_id))

            opp_defs = _resolve_players_by_team(opposing_team_id, ordered_players)
            paren_idx = raw_text.find("(")
            paren_defs = _find_names_in_text(raw_text[paren_idx:], name_map) if paren_idx != -1 else []
            def_id = opp_defs[0] if opp_defs else (paren_defs[0] if paren_defs else None)

            if def_id and any(k in text for k in ("broken up", "pass defended", "deflected", "batted")):
                events.append(_make_ev(f"{eid}:pbu", "pass_defended", opposing_team_id, def_id))
            elif def_id and any(k in text for k in ("qb hit", "pressure", "hurried")):
                events.append(_make_ev(f"{eid}:press", "qb_hit_pressure", opposing_team_id, def_id))
            return events

        is_first = _is_nfl_first_down(play, text)
        if is_scoring or "touchdown" in text:
            pass_type = "pass_td"
        elif yards >= 20:
            pass_type = "pass_completion_explosive"
        elif is_first:
            pass_type = "pass_completion_first_down"
        else:
            pass_type = "pass_completion_short"

        events = [_make_ev(eid, pass_type, team_id, qb_id, wr_id)]
        if down == 4 and not is_scoring and not is_first:
            opp_defs = _resolve_players_by_team(opposing_team_id, ordered_players)
            tackler = opp_defs[0] if opp_defs else None
            events.append(_make_ev(f"{eid}:4th", "fourth_down_stop", opposing_team_id, tackler))
        events.extend(_fumble_events(wr_id or qb_id))
        return events

    # 10. Rushing plays & QB scrambles
    is_rush = (
        "rush" in type_text
        or "scramble" in type_text
        or "scramble" in text
        or any(
            kw in text
            for kw in (
                "up the middle",
                "left end",
                "right end",
                "left tackle",
                "right tackle",
                "left guard",
                "right guard",
                "rushes",
                "kneel",
            )
        )
    )
    if is_rush:
        if "kneel" in text or "aborted" in text:
            return []
        rusher_id = ordered_players[0] if ordered_players else None
        opp_defs = _resolve_players_by_team(opposing_team_id, ordered_players[1:])
        tackler_id = opp_defs[0] if opp_defs else (ordered_players[1] if len(ordered_players) >= 2 else None)
        is_first = _is_nfl_first_down(play, text)

        if is_scoring or "touchdown" in text:
            rush_type = "rush_td"
        elif "scramble" in text and is_first:
            rush_type = "qb_scramble_first_down"
        elif yards >= 15:
            rush_type = "rush_explosive"
        elif is_first:
            rush_type = "rush_first_down"
        elif yards <= 0:
            rush_type = "rush_stuffed"
        else:
            rush_type = "rush_gain"

        events = [_make_ev(eid, rush_type, team_id, rusher_id)]
        if down == 4 and not is_scoring and not is_first:
            events.append(_make_ev(f"{eid}:4th", "fourth_down_stop", opposing_team_id, tackler_id))
        elif yards < 0 and tackler_id:
            events.append(_make_ev(f"{eid}:tfl", "tackle_for_loss", opposing_team_id, tackler_id))
        elif yards <= 2 and tackler_id and not is_scoring:
            events.append(_make_ev(f"{eid}:tkl", "tackle_solo_stop", opposing_team_id, tackler_id))

        events.extend(_fumble_events(rusher_id))
        return events

    # 11. Standalone fumble
    if "fumble" in type_text or "fumbles" in text or "fumble" in text:
        carrier = ordered_players[0] if ordered_players else None
        return _fumble_events(carrier)

    return []


def nfl_event_to_events(
    raw_event: dict,
    match_id: str,
    home_team_id: str,
    away_team_id: str,
    athlete_to_team: dict[str, str] | None = None,
    name_to_id: dict[str, str] | None = None,
) -> list[NormalizedEvent]:
    """Convert canonical nfl.json dicts (including VAR/stat reversals) or ESPN NFL plays."""
    if not isinstance(raw_event, dict):
        return []

    raw_type_obj = raw_event.get("event_type") or raw_event.get("type")
    if isinstance(raw_type_obj, dict):
        raw_type_str = str(raw_type_obj.get("text") or raw_type_obj.get("name") or "")
    else:
        raw_type_str = str(raw_type_obj or "")
    norm_type = raw_type_str.strip().lower().replace("-", "_").replace(" ", "_")

    if norm_type in _CANONICAL_NFL_EVENTS or (
        str(raw_event.get("action") or "").lower() in ("update", "delete")
        and "event_id" in raw_event
        and "type" not in raw_event
    ):
        home_id = str(home_team_id or "")
        if raw_event.get("clock_minute") is not None:
            clock_minute = float(raw_event["clock_minute"])
        else:
            period_obj = raw_event.get("period")
            p_num = (
                _safe_int(period_obj.get("number"), default=1)
                if isinstance(period_obj, dict)
                else _safe_int(period_obj, default=1)
            )
            clock_obj = raw_event.get("clock")
            c_disp = clock_obj.get("displayValue") if isinstance(clock_obj, dict) else clock_obj
            clock_minute = espn_nfl_clock_to_minute(p_num, c_disp)

        eid = str(
            raw_event.get("event_id")
            or raw_event.get("id")
            or raw_event.get("sequenceNumber")
            or f"{match_id}:{clock_minute}"
        )
        action_raw = str(raw_event.get("action") or "").strip().lower()
        if action_raw == "delete" or raw_event.get("deleted") is True or raw_event.get("is_deleted") is True:
            action = "delete"
        elif action_raw == "update" or raw_event.get("updated") is True or raw_event.get("modified") is True:
            action = "update"
        else:
            action = "add"

        raw_team = raw_event.get("team_id")
        if raw_team is None and isinstance(raw_event.get("team"), dict):
            raw_team = raw_event["team"].get("id")
        t_id = str(raw_team) if raw_team is not None and str(raw_team) != "" else home_id
        is_home = (
            bool(raw_event["is_home_team"])
            if "is_home_team" in raw_event and raw_event["is_home_team"] is not None
            else (t_id == home_id if home_id else True)
        )
        ev_type = norm_type if norm_type in _CANONICAL_NFL_EVENTS else "clock_tick"
        return [
            NormalizedEvent(
                event_id=eid,
                match_id=str(match_id),
                sport="nfl",
                clock_minute=clock_minute,
                event_type=ev_type,
                team_id=t_id,
                primary_player_id=raw_event.get("primary_player_id"),
                secondary_player_id=raw_event.get("secondary_player_id"),
                score_home=_safe_int(raw_event.get("score_home", raw_event.get("homeScore"))),
                score_away=_safe_int(raw_event.get("score_away", raw_event.get("awayScore"))),
                is_home_team=is_home,
                action=action,  # type: ignore[arg-type]
                label=raw_event.get("label") or raw_event.get("text") or ev_type,
            )
        ]

    return espn_nfl_play_to_events(
        raw_event,
        match_id=match_id,
        home_team_id=home_team_id,
        away_team_id=away_team_id,
        athlete_to_team=athlete_to_team,
        name_to_id=name_to_id,
    )


def hydrate_nfl_match_from_summary(
    match_id: str,
    summary: dict,
    registry: Any = None,
) -> dict:
    """Initialize an NFL match from an ESPN summary, replay plays, sync active mins, and return snapshot."""
    home_lineup, away_lineup, meta = build_nfl_lineups_from_summary(summary)
    home_team_id = meta["home_team_id"]
    away_team_id = meta["away_team_id"]
    athlete_to_team = meta["athlete_to_team"]
    name_to_id = meta["name_to_id"]

    raw_plays = _collect_nfl_raw_plays(summary)
    ordered_plays: list[tuple[float, int, dict]] = []
    for idx, play in enumerate(raw_plays):
        p_num = _safe_int((play.get("period") or {}).get("number"), default=1)
        c_disp = (play.get("clock") or {}).get("displayValue")
        ordered_plays.append((espn_nfl_clock_to_minute(p_num, c_disp), idx, play))
    ordered_plays.sort(key=lambda item: (item[0], item[1]))

    normalized_stream: list[NormalizedEvent] = []
    has_sub_events = False
    latest_clock = 0.0
    latest_home_score = 0
    latest_away_score = 0

    for _, _, play in ordered_plays:
        events = espn_nfl_play_to_events(
            play,
            match_id=match_id,
            home_team_id=home_team_id,
            away_team_id=away_team_id,
            athlete_to_team=athlete_to_team,
            name_to_id=name_to_id,
        )
        for ev in events:
            if ev.event_type in ("sub_in", "sub_out"):
                has_sub_events = True
            if ev.clock_minute > latest_clock:
                latest_clock = ev.clock_minute
            latest_home_score = ev.score_home
            latest_away_score = ev.score_away
            normalized_stream.append(ev)

    known_ids: set[str] = {
        p["player_id"] for p in home_lineup + away_lineup if p.get("player_id")
    }
    play_participants: set[str] = set()

    def _ensure_nfl_player(pid: Optional[str], tid: str, is_home: bool) -> None:
        if not pid:
            return
        play_participants.add(pid)
        if pid in known_ids:
            return
        known_ids.add(pid)
        resolved_tid = athlete_to_team.get(pid) or tid or (home_team_id if is_home else away_team_id)
        athlete_to_team[pid] = resolved_tid
        target_home = (
            resolved_tid == home_team_id
            if resolved_tid in (home_team_id, away_team_id)
            else is_home
        )
        entry = {
            "player_id": pid,
            "name": meta["athlete_names"].get(pid, f"Player {pid}"),
            "team_id": resolved_tid,
            "role": "DEFAULT",
            "starter": False,
            "did_not_play": False,
            "has_stats": True,
        }
        if target_home:
            home_lineup.append(entry)
        else:
            away_lineup.append(entry)

    for ev in normalized_stream:
        _ensure_nfl_player(ev.primary_player_id, ev.team_id, ev.is_home_team)
        if ev.secondary_player_id:
            _ensure_nfl_player(ev.secondary_player_id, ev.team_id, ev.is_home_team)

    profile = load_profile("nfl")
    if registry is None:
        engine = MatchRatingEngine(
            match_id=str(match_id),
            sport="nfl",
            home_lineup=home_lineup,
            away_lineup=away_lineup,
            profile_dict=profile,
            home_team_id=home_team_id or None,
            away_team_id=away_team_id or None,
        )
    else:
        engine = registry.init_match(
            match_id=str(match_id),
            sport="nfl",
            home_lineup=home_lineup,
            away_lineup=away_lineup,
            profile_dict=profile,
            home_team_id=home_team_id or None,
            away_team_id=away_team_id or None,
        )

    final_clock = max(latest_clock, meta.get("final_clock_minute", 0.0))
    if not has_sub_events and final_clock > 0.0:
        active_min = round(30.0 * min(1.0, final_clock / 60.0), 4)
        synthetic_subs: list[NormalizedEvent] = []
        for player in home_lineup + away_lineup:
            pid = player["player_id"]
            tid = player["team_id"]
            is_home = tid == home_team_id
            is_active = (
                bool(player.get("starter"))
                or bool(player.get("has_stats"))
                or (pid in play_participants)
            ) and not bool(player.get("did_not_play"))
            if not is_active:
                continue
            if player.get("starter"):
                if active_min < final_clock:
                    synthetic_subs.append(
                        NormalizedEvent(
                            event_id=f"{match_id}:nfl_sync_out:{pid}",
                            match_id=str(match_id),
                            sport="nfl",
                            clock_minute=active_min,
                            event_type="sub_out",
                            team_id=tid,
                            primary_player_id=pid,
                            score_home=latest_home_score,
                            score_away=latest_away_score,
                            is_home_team=is_home,
                            label="Active-unit minutes sync",
                        )
                    )
            else:
                synthetic_subs.append(
                    NormalizedEvent(
                        event_id=f"{match_id}:nfl_sync_in:{pid}",
                        match_id=str(match_id),
                        sport="nfl",
                        clock_minute=0.0,
                        event_type="sub_in",
                        team_id=tid,
                        primary_player_id=pid,
                        score_home=0,
                        score_away=0,
                        is_home_team=is_home,
                        label="Active-unit minutes sync",
                    )
                )
                if active_min < final_clock:
                    synthetic_subs.append(
                        NormalizedEvent(
                            event_id=f"{match_id}:nfl_sync_out:{pid}",
                            match_id=str(match_id),
                            sport="nfl",
                            clock_minute=active_min,
                            event_type="sub_out",
                            team_id=tid,
                            primary_player_id=pid,
                            score_home=latest_home_score,
                            score_away=latest_away_score,
                            is_home_team=is_home,
                            label="Active-unit minutes sync",
                        )
                    )

        combined = [
            (ev.clock_minute, 0 if ev.event_type == "sub_in" else 1, idx, ev)
            for idx, ev in enumerate(synthetic_subs + normalized_stream)
        ]
        combined.sort(key=lambda item: (item[0], item[1], item[2]))
        for _, _, _, ev in combined:
            engine.process_event(ev)
    else:
        for ev in normalized_stream:
            engine.process_event(ev)

    if final_clock > 0.0:
        engine.process_event(
            NormalizedEvent(
                event_id=f"{match_id}:final_clock_tick",
                match_id=str(match_id),
                sport="nfl",
                clock_minute=final_clock,
                event_type="clock_tick",
                team_id=home_team_id,
                score_home=latest_home_score,
                score_away=latest_away_score,
                is_home_team=True,
                label="Final clock sync",
            )
        )

    return engine.get_snapshot()


# ---------------------------------------------------------------------------
# UFC / MMA Adapter (3-Round & 5-Round Unified Rules + ESPN Bout Summary)
# ---------------------------------------------------------------------------


def normalize_ufc_role(raw_pos: str | None) -> str:
    """Normalize raw MMA/UFC fighting style into STRIKER, GRAPPLER, ALLROUND, or DEFAULT."""
    if not raw_pos:
        return "DEFAULT"
    cleaned = str(raw_pos).strip().upper()
    if not cleaned:
        return "DEFAULT"
    if cleaned in _UFC_ROLE_MAP:
        return _UFC_ROLE_MAP[cleaned]
    for sep in ("/", "-", ","):
        if sep in cleaned:
            first = cleaned.split(sep, 1)[0].strip()
            if first in _UFC_ROLE_MAP:
                return _UFC_ROLE_MAP[first]
    return "DEFAULT"


def ufc_bout_clock_to_minute(
    round_num: int,
    clock_display: str | None,
    round_length: float = 5.0,
    clock_is_elapsed: bool = True,
) -> float:
    """Convert UFC round + clock ('MM:SS' or 'SS.s') into total elapsed bout minutes."""
    r = _safe_int(round_num, default=1)
    if r < 1:
        r = 1
    r_len = max(1.0, float(round_length or 5.0))
    round_start = (r - 1) * r_len

    if clock_display is None or str(clock_display).strip() == "":
        return round(round_start, 4)

    text = str(clock_display).strip()
    parsed_min: Optional[float] = None
    if ":" in text:
        mins_str, secs_str = text.split(":", 1)
        mins = _safe_float(mins_str) if mins_str.strip() else 0.0
        secs = _safe_float(secs_str)
        if mins is not None and secs is not None:
            parsed_min = mins + secs / 60.0
    else:
        secs = _safe_float(text)
        if secs is not None:
            parsed_min = secs / 60.0

    if parsed_min is None:
        return round(round_start, 4)

    parsed_min = max(0.0, min(r_len, parsed_min))
    elapsed = parsed_min if clock_is_elapsed else (r_len - parsed_min)
    return round(round_start + elapsed, 4)


def _map_ufc_event_type(raw_event: dict[str, Any]) -> Optional[str]:
    raw_type_field = raw_event.get("event_type") or raw_event.get("type")
    if isinstance(raw_type_field, dict):
        raw_type_str = str(raw_type_field.get("text") or raw_type_field.get("name") or "")
    else:
        raw_type_str = str(raw_type_field or "")
    norm_type = raw_type_str.strip().lower().replace("-", "_").replace(" ", "_")

    if norm_type in _CANONICAL_UFC_EVENTS:
        return norm_type

    text = str(raw_event.get("text") or raw_event.get("label") or "").strip().lower()
    combined = f"{raw_type_str.lower()} {text}".strip()

    if norm_type in ("round_end", "end_round", "end_of_round", "end_bout"):
        return "clock_tick"
    if "dq" in norm_type or "disqualification" in combined:
        return "dq_loss"
    if "point deduction" in combined or "point_deduction" in norm_type:
        return "point_deduction"
    if "foul" in combined or "warning" in combined:
        return "foul_warning"
    if "doctor" in combined:
        return "doctor_stoppage_win"
    if "submission" in combined and ("win" in combined or "finish" in combined or norm_type == "submission"):
        return "submission_finish"
    if any(k in combined for k in ("ko/tko", "ko_tko", "knockout", "tko")) and ("finish" in combined or "win" in combined or norm_type in ("ko", "tko", "ko_tko")):
        return "ko_tko_finish"
    if "knockdown" in combined:
        if "heavy" in combined or "hard" in combined:
            return "knockdown_heavy"
        return "knockdown_flash"
    if "rocked" in combined or "wobbled" in combined or "stunned" in combined:
        return "fighter_rocked_wobbled"
    if "cut" in combined or "swelling" in combined:
        return "cut_or_swelling_inflicted"
    if "sub_escape" in norm_type or "escape" in combined:
        return "sub_escape"
    if "submission attempt" in combined or "sub_attempt" in norm_type:
        if "deep" in combined or "locked" in combined or "tight" in combined:
            return "sub_attempt_deep_locked"
        return "sub_attempt_shallow"
    if "takedown" in combined:
        if "defend" in combined or "stuff" in combined:
            return "takedown_defended"
        if "dominant" in combined or "mount" in combined or "back" in combined or "slam" in combined:
            return "takedown_landed_dominant"
        return "takedown_landed_guard"
    if "mount" in combined or "back control" in combined or "back mount" in combined:
        return "position_advance_mount_back"
    if "guard pass" in combined or "pass guard" in combined:
        return "guard_pass"
    if "reversal" in combined or "sweep" in combined:
        return "reversal_sweep"
    if "control" in combined:
        if "passive" in combined:
            return "control_time_30s_passive"
        return "control_time_30s_active"
    if "slip" in combined or "defended" in combined:
        return "strike_defended_slip"
    if "missed" in combined:
        return "sig_strike_missed"
    if "strike" in combined:
        if "ground" in combined:
            return "sig_strike_ground_heavy"
        if "clinch" in combined:
            return "sig_strike_clinch"
        if "leg" in combined:
            return "sig_strike_leg_distance"
        if "body" in combined:
            return "sig_strike_body_distance"
        return "sig_strike_head_distance"
    return None


def ufc_event_to_events(
    raw_event: dict,
    match_id: str,
    red_corner_id: str = "",
    blue_corner_id: str = "",
) -> list[NormalizedEvent]:
    """Convert a canonical ufc.json or vendor MMA event dict into NormalizedEvents."""
    if not isinstance(raw_event, dict):
        return []

    red_id = str(red_corner_id or "")
    blue_id = str(blue_corner_id or "")

    if raw_event.get("clock_minute") is not None:
        clock_minute = float(raw_event["clock_minute"])
    else:
        round_num = _safe_int(
            raw_event.get("round")
            or (raw_event.get("period") or {}).get("number")
            if isinstance(raw_event.get("period"), dict)
            else raw_event.get("round", raw_event.get("period", 1)),
            default=1,
        )
        clock_obj = raw_event.get("clock", raw_event.get("time"))
        c_disp = clock_obj.get("displayValue") if isinstance(clock_obj, dict) else clock_obj
        clock_is_elapsed = bool(raw_event.get("clock_is_elapsed", True))
        clock_minute = ufc_bout_clock_to_minute(
            round_num,
            c_disp,
            clock_is_elapsed=clock_is_elapsed,
        )

    eid = str(
        raw_event.get("event_id")
        or raw_event.get("id")
        or raw_event.get("sequenceNumber")
        or f"{match_id}:{clock_minute}"
    )

    action_raw = str(raw_event.get("action") or "").strip().lower()
    if action_raw == "delete" or raw_event.get("deleted") is True or raw_event.get("is_deleted") is True:
        action = "delete"
    elif action_raw == "update" or raw_event.get("updated") is True or raw_event.get("modified") is True:
        action = "update"
    else:
        action = "add"

    ev_type = _map_ufc_event_type(raw_event)
    if ev_type is None:
        if action in ("delete", "update"):
            ev_type = "sig_strike_head_distance"
        else:
            return []

    participants = _extract_participant_ids(raw_event)
    primary_raw = raw_event.get("primary_player_id") or raw_event.get("fighter_id") or raw_event.get("player_id")
    if primary_raw is None and participants:
        primary_raw = participants[0]
    primary_id = str(primary_raw).strip() if primary_raw is not None and str(primary_raw).strip() else None

    secondary_raw = raw_event.get("secondary_player_id") or raw_event.get("opponent_id")
    if secondary_raw is None and len(participants) >= 2:
        secondary_raw = participants[1]
    if secondary_raw is None and primary_id and red_id and blue_id:
        if primary_id == red_id:
            secondary_raw = blue_id
        elif primary_id == blue_id:
            secondary_raw = red_id
    secondary_id = (
        str(secondary_raw).strip()
        if secondary_raw is not None and str(secondary_raw).strip()
        else None
    )

    raw_team = raw_event.get("team_id") or raw_event.get("corner_id")
    team_id = str(raw_team).strip() if raw_team is not None and str(raw_team).strip() else (primary_id or red_id)
    if "is_home_team" in raw_event and raw_event["is_home_team"] is not None:
        is_home = bool(raw_event["is_home_team"])
    else:
        is_home = team_id == red_id if red_id else True

    return [
        NormalizedEvent(
            event_id=eid,
            match_id=str(match_id),
            sport="ufc",
            clock_minute=clock_minute,
            event_type=ev_type,
            team_id=team_id,
            primary_player_id=primary_id,
            secondary_player_id=secondary_id,
            score_home=_safe_int(raw_event.get("score_home")),
            score_away=_safe_int(raw_event.get("score_away")),
            is_home_team=is_home,
            action=action,  # type: ignore[arg-type]
            label=str(raw_event.get("label") or raw_event.get("text") or ev_type),
        )
    ]


def _extract_ufc_fighter(raw: Any, fallback_id: str) -> dict[str, Any]:
    if not isinstance(raw, dict):
        return {
            "player_id": fallback_id,
            "name": fallback_id,
            "team_id": fallback_id,
            "role": "DEFAULT",
            "starter": True,
            "winner": False,
        }
    fid = str(raw.get("id") or raw.get("player_id") or fallback_id).strip() or fallback_id
    name = str(raw.get("name") or raw.get("displayName") or fid)
    role = normalize_ufc_role(raw.get("role") or raw.get("style") or raw.get("stance"))
    return {
        "player_id": fid,
        "name": name,
        "team_id": fid,
        "role": role,
        "starter": True,
        "winner": bool(raw.get("winner", False)),
        "stats": raw.get("stats") if isinstance(raw.get("stats"), dict) else {},
    }


def hydrate_ufc_bout_from_data(
    bout_id: str,
    bout_data: dict,
    registry: Any = None,
) -> dict:
    """Hydrate a UFC/MMA bout from events/plays or an ESPN bout summary and return snapshot."""
    fighters_list = bout_data.get("fighters") or []
    raw_f1 = (
        bout_data.get("fighter1")
        or bout_data.get("red_corner")
        or (fighters_list[0] if len(fighters_list) >= 1 else {})
    )
    raw_f2 = (
        bout_data.get("fighter2")
        or bout_data.get("blue_corner")
        or (fighters_list[1] if len(fighters_list) >= 2 else {})
    )

    f1 = _extract_ufc_fighter(raw_f1, f"{bout_id}:red")
    f2 = _extract_ufc_fighter(raw_f2, f"{bout_id}:blue")
    red_id = f1["player_id"]
    blue_id = f2["player_id"]

    rounds_val = _safe_int(bout_data.get("rounds"), default=3)
    is_five_round = (
        rounds_val == 5
        or bool(bout_data.get("isTitleFight") or bout_data.get("is_title_fight"))
        or bool(bout_data.get("isMainEvent") or bout_data.get("is_main_event"))
    )
    t_reg = 25.0 if is_five_round else 15.0
    profile = load_profile("ufc")

    home_lineup = [
        {
            "player_id": red_id,
            "name": f1["name"],
            "team_id": red_id,
            "role": f1["role"],
            "starter": True,
        }
    ]
    away_lineup = [
        {
            "player_id": blue_id,
            "name": f2["name"],
            "team_id": blue_id,
            "role": f2["role"],
            "starter": True,
        }
    ]

    if registry is None:
        engine = MatchRatingEngine(
            match_id=str(bout_id),
            sport="ufc",
            home_lineup=home_lineup,
            away_lineup=away_lineup,
            profile_dict=profile,
            home_team_id=red_id,
            away_team_id=blue_id,
            t_reg=t_reg,
        )
    else:
        engine = registry.init_match(
            match_id=str(bout_id),
            sport="ufc",
            home_lineup=home_lineup,
            away_lineup=away_lineup,
            profile_dict=profile,
            home_team_id=red_id,
            away_team_id=blue_id,
            t_reg=t_reg,
        )

    bout_round = _safe_int(bout_data.get("round"), default=0)
    bout_time = bout_data.get("time") or bout_data.get("clock")
    finish_clock = 0.0
    if bout_round >= 1:
        if bout_time:
            finish_clock = ufc_bout_clock_to_minute(bout_round, str(bout_time), clock_is_elapsed=True)
        else:
            finish_clock = float(bout_round) * 5.0
    elif f1["winner"] or f2["winner"]:
        finish_clock = t_reg

    raw_events = bout_data.get("events") or bout_data.get("plays") or []
    if raw_events:
        normalized: list[NormalizedEvent] = []
        for raw_ev in raw_events:
            normalized.extend(
                ufc_event_to_events(
                    raw_ev,
                    match_id=bout_id,
                    red_corner_id=red_id,
                    blue_corner_id=blue_id,
                )
            )
        ordered = [(ev.clock_minute, idx, ev) for idx, ev in enumerate(normalized)]
        ordered.sort(key=lambda item: (item[0], item[1]))
        latest_clock = finish_clock
        for _, _, ev in ordered:
            if ev.clock_minute > latest_clock:
                latest_clock = ev.clock_minute
            engine.process_event(ev)
        if latest_clock > 0.0:
            engine.process_event(
                NormalizedEvent(
                    event_id=f"{bout_id}:final_clock_tick",
                    match_id=str(bout_id),
                    sport="ufc",
                    clock_minute=latest_clock,
                    event_type="clock_tick",
                    team_id=red_id,
                    is_home_team=True,
                    label="Bout clock sync",
                )
            )
        return engine.get_snapshot()

    # ESPN UFC bout summary synthesis (stats + finish method + bout duration)
    synth_events: list[NormalizedEvent] = []
    stats_container = bout_data.get("stats") if isinstance(bout_data.get("stats"), dict) else {}
    fighter_stats_pairs = [
        (red_id, blue_id, True, f1["stats"] or stats_container.get(red_id) or stats_container.get("fighter1") or {}),
        (blue_id, red_id, False, f2["stats"] or stats_container.get(blue_id) or stats_container.get("fighter2") or {}),
    ]

    stat_key_to_event = (
        (("sig_strikes_head", "sigStrikesHead"), "sig_strike_head_distance"),
        (("sig_strikes_body", "sigStrikesBody"), "sig_strike_body_distance"),
        (("sig_strikes_leg", "sigStrikesLeg"), "sig_strike_leg_distance"),
        (("sig_strikes_clinch", "sigStrikesClinch"), "sig_strike_clinch"),
        (("sig_strikes_ground", "sigStrikesGround"), "sig_strike_ground_heavy"),
        (("sig_strikes", "sigStrikes"), "sig_strike_head_distance"),
        (("knockdowns",), "knockdown_flash"),
        (("takedowns", "takedownsLanded"), "takedown_landed_guard"),
        (("sub_attempts", "subAttempts", "submissionAttempts"), "sub_attempt_shallow"),
    )

    span_end = max(0.5, finish_clock - 0.05) if finish_clock > 0.0 else 0.5
    for fid, opp_id, is_red, st in fighter_stats_pairs:
        if not isinstance(st, dict) or not st:
            continue
        for key_aliases, ev_type in stat_key_to_event:
            raw_count = next((st.get(k) for k in key_aliases if st.get(k) is not None), 0)
            count = min(200, max(0, _safe_int(raw_count, default=0)))
            st_key = key_aliases[0]
            for i in range(count):
                t_min = round(0.1 + (span_end - 0.1) * ((i + 1) / (count + 1)), 4)
                synth_events.append(
                    NormalizedEvent(
                        event_id=f"{bout_id}:stat:{fid}:{st_key}:{i}",
                        match_id=str(bout_id),
                        sport="ufc",
                        clock_minute=t_min,
                        event_type=ev_type,
                        team_id=fid,
                        primary_player_id=fid,
                        secondary_player_id=opp_id,
                        is_home_team=is_red,
                        label=ev_type.replace("_", " ").title(),
                    )
                )
        raw_ctrl = next(
            (
                st.get(k)
                for k in ("control_seconds", "controlSeconds", "controlTimeSeconds")
                if st.get(k) is not None
            ),
            0,
        )
        ctrl_sec = max(0, _safe_int(raw_ctrl, default=0))
        ctrl_blocks = min(50, ctrl_sec // 30)
        for i in range(ctrl_blocks):
            t_min = round(0.1 + (span_end - 0.1) * ((i + 1) / (ctrl_blocks + 1)), 4)
            synth_events.append(
                NormalizedEvent(
                    event_id=f"{bout_id}:ctrl:{fid}:{i}",
                    match_id=str(bout_id),
                    sport="ufc",
                    clock_minute=t_min,
                    event_type="control_time_30s_active",
                    team_id=fid,
                    primary_player_id=fid,
                    secondary_player_id=opp_id,
                    is_home_team=is_red,
                    label="30s control segment",
                )
            )

    winner_id = red_id if f1["winner"] else (blue_id if f2["winner"] else None)
    loser_id = blue_id if winner_id == red_id else (red_id if winner_id == blue_id else None)
    winner_is_red = winner_id == red_id
    method = str(bout_data.get("method") or bout_data.get("result") or "").strip().lower()

    if winner_id and loser_id:
        finish_type: Optional[str] = None
        if "dq" in method or "disqualification" in method:
            finish_type = "dq_loss"
        elif "doctor" in method:
            finish_type = "doctor_stoppage_win"
        elif "sub" in method:
            finish_type = "submission_finish"
        elif "ko" in method or "tko" in method or "knockout" in method:
            finish_type = "ko_tko_finish"

        if finish_type == "dq_loss":
            synth_events.append(
                NormalizedEvent(
                    event_id=f"{bout_id}:finish",
                    match_id=str(bout_id),
                    sport="ufc",
                    clock_minute=finish_clock,
                    event_type="dq_loss",
                    team_id=loser_id,
                    primary_player_id=loser_id,
                    secondary_player_id=winner_id,
                    is_home_team=not winner_is_red,
                    label=f"DQ loss ({bout_data.get('method', '')})".strip(),
                )
            )
        elif finish_type is not None:
            synth_events.append(
                NormalizedEvent(
                    event_id=f"{bout_id}:finish",
                    match_id=str(bout_id),
                    sport="ufc",
                    clock_minute=finish_clock,
                    event_type=finish_type,
                    team_id=winner_id,
                    primary_player_id=winner_id,
                    secondary_player_id=loser_id,
                    is_home_team=winner_is_red,
                    label=str(bout_data.get("method") or finish_type),
                )
            )

    synth_events.sort(key=lambda ev: ev.clock_minute)
    for ev in synth_events:
        engine.process_event(ev)

    if finish_clock > 0.0:
        engine.process_event(
            NormalizedEvent(
                event_id=f"{bout_id}:final_clock_tick",
                match_id=str(bout_id),
                sport="ufc",
                clock_minute=finish_clock,
                event_type="clock_tick",
                team_id=red_id,
                is_home_team=True,
                label="Bout duration sync",
            )
        )

    return engine.get_snapshot()
