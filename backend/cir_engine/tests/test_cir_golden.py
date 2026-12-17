"""
Comprehensive verification suite for the Contextual Impact Rating (CIR v1.0) engine.

Covers:
1. Golden Verification Test Vectors (Football, Basketball, NFL, UFC/MMA)
2. Layer 1-6 math core & edge cases
3. MatchRatingEngine consistency, replay determinism, active minutes, and performance
4. Football & ESPN NBA feed adapters (adapter.py)
5. NFL Engine & ESPN NFL adapter end-to-end verification
6. UFC / MMA Engine & bout hydration adapter end-to-end verification
"""
from __future__ import annotations

import copy
from decimal import Decimal
import time

import pytest

from backend.cir_engine.adapter import (
    espn_nba_clock_to_minute,
    espn_nba_play_to_events,
    espn_nfl_clock_to_minute,
    espn_nfl_play_to_events,
    football_event_to_events,
    hydrate_nba_match_from_summary,
    hydrate_nfl_match_from_summary,
    hydrate_ufc_bout_from_data,
    normalize_nfl_role,
    normalize_ufc_role,
    to_normalized_events,
    ufc_bout_clock_to_minute,
)
from backend.cir_engine.engine import MatchRatingEngine
from backend.cir_engine.math_core import (
    compute_cohesion_bonus,
    compute_event_delta_v,
    compute_event_impact,
    compute_leverage,
    compute_z_score,
    load_profile,
    map_z_to_rating,
)
from backend.cir_engine.models import NormalizedEvent


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _make_football_lineups(
    home_team: str = "home_fc",
    away_team: str = "away_fc",
) -> tuple[list[dict], list[dict]]:
    home = [
        {"player_id": "h_gk", "team_id": home_team, "role": "GK", "is_starter": True, "name": "Home GK"},
        {"player_id": "h_def1", "team_id": home_team, "role": "DEF", "is_starter": True, "name": "Home DEF 1"},
        {"player_id": "h_mid1", "team_id": home_team, "role": "MID", "is_starter": True, "name": "Home MID 1"},
        {"player_id": "h_mid2", "team_id": home_team, "role": "MID", "is_starter": True, "name": "Home MID 2"},
        {"player_id": "h_fwd1", "team_id": home_team, "role": "FWD", "is_starter": True, "name": "Home FWD 1"},
        {"player_id": "h_sub1", "team_id": home_team, "role": "MID", "is_starter": False, "name": "Home Sub 1"},
    ]
    away = [
        {"player_id": "a_gk", "team_id": away_team, "role": "GK", "is_starter": True, "name": "Away GK"},
        {"player_id": "a_def1", "team_id": away_team, "role": "DEF", "is_starter": True, "name": "Away DEF 1"},
        {"player_id": "a_mid1", "team_id": away_team, "role": "MID", "is_starter": True, "name": "Away MID 1"},
        {"player_id": "a_fwd1", "team_id": away_team, "role": "FWD", "is_starter": True, "name": "Away FWD 1"},
    ]
    return home, away


def _make_basketball_lineups(
    home_team: str = "LAL",
    away_team: str = "BOS",
) -> tuple[list[dict], list[dict]]:
    home = [
        {"player_id": "h_g1", "team_id": home_team, "role": "G", "starter": True, "name": "Home G1"},
        {"player_id": "h_g2", "team_id": home_team, "role": "G", "starter": True, "name": "Home G2"},
        {"player_id": "h_f1", "team_id": home_team, "role": "F", "starter": True, "name": "Home F1"},
        {"player_id": "h_f2", "team_id": home_team, "role": "F", "starter": True, "name": "Home F2"},
        {"player_id": "h_c1", "team_id": home_team, "role": "C", "starter": True, "name": "Home C1"},
        {"player_id": "h_bench", "team_id": home_team, "role": "G", "starter": False, "name": "Home Bench"},
    ]
    away = [
        {"player_id": "a_g1", "team_id": away_team, "role": "G", "starter": True, "name": "Away G1"},
        {"player_id": "a_g2", "team_id": away_team, "role": "G", "starter": True, "name": "Away G2"},
        {"player_id": "a_f1", "team_id": away_team, "role": "F", "starter": True, "name": "Away F1"},
        {"player_id": "a_f2", "team_id": away_team, "role": "F", "starter": True, "name": "Away F2"},
        {"player_id": "a_c1", "team_id": away_team, "role": "C", "starter": True, "name": "Away C1"},
    ]
    return home, away


def _make_nfl_lineups(
    home_team: str = "KC",
    away_team: str = "BUF",
) -> tuple[list[dict], list[dict]]:
    home = [
        {"player_id": "h_qb", "team_id": home_team, "role": "QB", "starter": True, "name": "Home QB"},
        {"player_id": "h_rb", "team_id": home_team, "role": "RB", "starter": True, "name": "Home RB"},
        {"player_id": "h_wr", "team_id": home_team, "role": "WR", "starter": True, "name": "Home WR"},
        {"player_id": "h_ol", "team_id": home_team, "role": "LT", "starter": True, "name": "Home LT"},
        {"player_id": "h_edge", "team_id": home_team, "role": "DE", "starter": True, "name": "Home DE"},
        {"player_id": "h_cb", "team_id": home_team, "role": "CB", "starter": True, "name": "Home CB"},
        {"player_id": "h_k", "team_id": home_team, "role": "K", "starter": True, "name": "Home K"},
    ]
    away = [
        {"player_id": "a_qb", "team_id": away_team, "role": "QB", "starter": True, "name": "Away QB"},
        {"player_id": "a_wr", "team_id": away_team, "role": "WR", "starter": True, "name": "Away WR"},
        {"player_id": "a_ol", "team_id": away_team, "role": "OT", "starter": True, "name": "Away OT"},
        {"player_id": "a_edge", "team_id": away_team, "role": "EDGE", "starter": True, "name": "Away EDGE"},
        {"player_id": "a_lb", "team_id": away_team, "role": "LB", "starter": True, "name": "Away LB"},
        {"player_id": "a_cb", "team_id": away_team, "role": "CB", "starter": True, "name": "Away CB"},
        {"player_id": "a_s", "team_id": away_team, "role": "FS", "starter": True, "name": "Away FS"},
    ]
    return home, away


def _make_ufc_lineups(
    red_id: str = "fighter_red",
    blue_id: str = "fighter_blue",
    red_role: str = "STRIKER",
    blue_role: str = "GRAPPLER",
) -> tuple[list[dict], list[dict]]:
    home = [
        {"player_id": red_id, "team_id": red_id, "role": red_role, "starter": True, "name": "Red Corner"},
    ]
    away = [
        {"player_id": blue_id, "team_id": blue_id, "role": blue_role, "starter": True, "name": "Blue Corner"},
    ]
    return home, away


# ---------------------------------------------------------------------------
# 1. Golden Verification Test Vectors (Technical Specification Section 6)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "name,sport,role,minutes_played,total_impact,expected_z,expected_r",
    [
        ("Neutral Kickoff", "football", "MID", 0.0, 0.00, 0.00, 6.0),
        ("4-Goal Striker w/ Blunders", "football", "FWD", 90.0, 0.95, 1.21, 7.6),
        ("0-Goal Controlling Midfielder", "football", "MID", 90.0, 1.49, 2.63, 8.9),
        ("Strong 42-pt Scorer", "basketball", "G", 38.0, 22.62, 2.60, 8.8),
        ("Rough 42-pt Scorer", "basketball", "G", 38.0, 11.74, 1.06, 7.4),
        ("14-pt Two-Way Playmaker", "basketball", "G", 36.0, 21.70, 2.56, 8.8),
        ("8-pt Defensive/Playmaking Anchor", "basketball", "F", 34.0, 13.93, 1.50, 7.9),
        ("24-pt Brick-Heavy Chucker", "basketball", "G", 36.0, -2.01, -0.87, 4.7),
    ],
)
def test_golden_vectors_exact_within_spec_tolerance(
    name: str,
    sport: str,
    role: str,
    minutes_played: float,
    total_impact: float,
    expected_z: float,
    expected_r: float,
) -> None:
    """Verify Golden Test Vectors 1-5 match Section 6 Z_i and R_i within +/- 0.05."""
    profile = load_profile(sport)
    role_spec = profile["roles"][role]
    z = compute_z_score(
        total_impact=total_impact,
        minutes_played=minutes_played,
        mu_role=float(role_spec["mu"]),
        sigma_role=float(role_spec["sigma"]),
        t_std=float(profile["t_std"]),
        m_0=float(profile["m_0"]),
    )
    rating = map_z_to_rating(z)
    assert abs(z - expected_z) <= 0.01, f"{name}: got Z={z}, expected {expected_z}"
    assert abs(rating - expected_r) <= 0.05, f"{name}: got R={rating}, expected {expected_r}"


def test_golden_vector_6_four_minute_sub_with_interception() -> None:
    """
    Verify Golden Vector 6 (4-Min Sub w/ 1 Interception: Football, MID, m=4.0, S=+0.16).

    Exact Section 2.5/2.6 formulas produce:
      E[S] = 0.15 * (4.0 / 90.0) = 0.006667
      denom = 0.45 * sqrt((4.0 + 25.0) / 90.0) = 0.255441
      Z = (0.16 - 0.006667) / 0.255441 = +0.60027 (+0.60)
      R_unrounded = 1.0 + 9.0 / (1.0 + exp(-(0.65 * 0.60027 + ln(1.25)))) = 6.8380 -> 6.8
    Note: The Section 6 summary table prints 6.9 (rounded differently in the paper),
    so we assert Z=+0.60 within 0.01 and R=6.8 (within 0.1 of the spec table's 6.9).
    """
    profile = load_profile("football")
    role_spec = profile["roles"]["MID"]
    z = compute_z_score(
        total_impact=0.16,
        minutes_played=4.0,
        mu_role=float(role_spec["mu"]),
        sigma_role=float(role_spec["sigma"]),
        t_std=float(profile["t_std"]),
        m_0=float(profile["m_0"]),
    )
    rating = map_z_to_rating(z)
    assert abs(z - 0.60) <= 0.01
    assert rating == 6.8
    assert abs(Decimal(str(rating)) - Decimal("6.9")) <= Decimal("0.1")

    # End-to-end engine check: sub enters at 0.0, makes a high-value interception (+0.16 at L=1.0), subs out at 4.0
    home, away = _make_football_lineups()
    engine = MatchRatingEngine("gv6", "football", home, away, profile)
    engine.process_event(
        NormalizedEvent(
            event_id="e1",
            match_id="gv6",
            sport="football",
            clock_minute=0.0,
            event_type="sub_in",
            team_id="home_fc",
            primary_player_id="h_sub1",
            score_home=0,
            score_away=0,
            is_home_team=True,
        )
    )
    engine.process_event(
        NormalizedEvent(
            event_id="e2",
            match_id="gv6",
            sport="football",
            clock_minute=0.0,
            event_type="interception_high_value",
            team_id="home_fc",
            primary_player_id="h_sub1",
            score_home=0,
            score_away=0,
            is_home_team=True,
        )
    )
    engine.process_event(
        NormalizedEvent(
            event_id="e3",
            match_id="gv6",
            sport="football",
            clock_minute=4.0,
            event_type="sub_out",
            team_id="home_fc",
            primary_player_id="h_sub1",
            score_home=0,
            score_away=0,
            is_home_team=True,
        )
    )
    snap = engine.get_snapshot()
    sub_data = snap["players"]["h_sub1"]
    assert sub_data["minutes_played"] == 4.0
    assert abs(sub_data["z_score"] - 0.60) <= 0.01
    assert sub_data["rating"] == 6.8


def test_golden_vectors_end_to_end_engine_neutral_kickoff_and_impact_states() -> None:
    """Verify Neutral Kickoff via MatchRatingEngine and exact Z/R mapping for engine states."""
    home, away = _make_football_lineups()
    engine = MatchRatingEngine("gv_kickoff", "football", home, away)
    snap = engine.get_snapshot()
    assert snap["clock_minute"] == 0.0
    for pid in ("h_gk", "h_def1", "h_mid1", "h_fwd1", "h_sub1"):
        assert snap["players"][pid]["rating"] == 6.0
        assert snap["players"][pid]["z_score"] == 0.0
        assert snap["players"][pid]["has_participated"] is False

    # Verify engine _recalculate_player matches Golden Vectors 2-5 exactly
    for sport, role, minutes, impact, exp_z, exp_r in [
        ("football", "FWD", 90.0, 0.95, 1.21, 7.6),
        ("football", "MID", 90.0, 1.49, 2.63, 8.9),
        ("basketball", "G", 38.0, 22.62, 2.60, 8.8),
        ("basketball", "G", 38.0, 11.74, 1.06, 7.4),
        ("basketball", "G", 36.0, 21.70, 2.56, 8.8),
        ("basketball", "F", 34.0, 13.93, 1.50, 7.9),
        ("basketball", "G", 36.0, -2.01, -0.87, 4.7),
    ]:
        h_lu = [{"player_id": "p1", "team_id": "t1", "role": role, "is_starter": True}]
        a_lu = [{"player_id": "p2", "team_id": "t2", "role": role, "is_starter": True}]
        eng = MatchRatingEngine("gv_eng", sport, h_lu, a_lu)
        state = eng._players["p1"]
        state.cum_impact = impact
        state.event_count = 1
        eng._current_clock_minute = minutes
        eng._recalculate_player(state, minutes)
        assert abs(state.z_score - exp_z) <= 0.01
        assert abs(state.rating - exp_r) <= 0.05


@pytest.mark.parametrize(
    "label,counts,expected_z,expected_rating",
    [
        (
            "Strong 42-pt Scorer",
            {
                "fg2_made": 9,
                "fg2_missed": 6,
                "fg3_made": 4,
                "fg3_missed": 5,
                "ft_made": 12,
                "ft_missed": 2,
                "assist_fg2": 2,
                "defensive_rebound": 5,
                "steal": 1,
                "turnover_live_ball": 2,
                "foul_personal": 2,
            },
            2.60,
            8.8,
        ),
        (
            "Rough 42-pt Scorer",
            {
                "fg2_made": 9,
                "fg2_missed": 10,
                "fg3_made": 4,
                "fg3_missed": 8,
                "ft_made": 12,
                "ft_missed": 3,
                "assist_fg2": 2,
                "defensive_rebound": 4,
                "turnover_live_ball": 4,
                "foul_personal": 4,
            },
            1.06,
            7.4,
        ),
    ],
)
def test_basketball_42pt_event_stream_simulation(
    label: str,
    counts: dict[str, int],
    expected_z: float,
    expected_rating: float,
) -> None:
    """Reproduce 42-pt box scores event-by-event through MatchRatingEngine.process_event()."""
    home = [
        {"player_id": "star", "team_id": "LAL", "role": "G", "starter": True, "name": "Star Guard"},
        {"player_id": "mate", "team_id": "LAL", "role": "F", "starter": True, "name": "Teammate"},
    ]
    away = [
        {"player_id": "opp", "team_id": "BOS", "role": "G", "starter": True, "name": "Opp Guard"},
    ]
    engine = MatchRatingEngine("sim_42", "basketball", home, away)

    idx = 0
    for etype, n in counts.items():
        for _ in range(n):
            idx += 1
            if etype == "assist_fg2":
                ev = NormalizedEvent(
                    event_id=f"sim_{idx}",
                    match_id="sim_42",
                    sport="basketball",
                    clock_minute=0.0,
                    event_type="fg2_made",
                    team_id="LAL",
                    primary_player_id="mate",
                    secondary_player_id="star",
                    score_home=0,
                    score_away=0,
                    is_home_team=True,
                )
            else:
                ev = NormalizedEvent(
                    event_id=f"sim_{idx}",
                    match_id="sim_42",
                    sport="basketball",
                    clock_minute=0.0,
                    event_type=etype,
                    team_id="LAL",
                    primary_player_id="star",
                    score_home=0,
                    score_away=0,
                    is_home_team=True,
                )
            engine.process_event(ev)

    engine.process_event(
        NormalizedEvent(
            event_id="sim_sub_out",
            match_id="sim_42",
            sport="basketball",
            clock_minute=38.0,
            event_type="sub_out",
            team_id="LAL",
            primary_player_id="star",
            score_home=0,
            score_away=0,
            is_home_team=True,
        )
    )
    snap = engine.get_snapshot()["players"]["star"]
    assert snap["minutes_played"] == 38.0
    assert abs(snap["z_score"] - expected_z) <= 0.05, f"{label}: got Z={snap['z_score']}"
    assert abs(snap["rating"] - expected_rating) <= 0.05, f"{label}: got R={snap['rating']}"


# ---------------------------------------------------------------------------
# 2. Layer 1-6 Math & Edge Cases
# ---------------------------------------------------------------------------


def test_layer1_football_xg_assisted_unassisted_missed_saved() -> None:
    """Verify Priority 1 xG resolution for assisted, unassisted, missed, and saved shots."""
    profile = load_profile("football")

    # Assisted goal: primary = (1 - xg) + 0.30 * xg, secondary = 0.70 * xg
    ev_assisted = NormalizedEvent(
        event_id="xg1",
        match_id="m1",
        sport="football",
        clock_minute=10.0,
        event_type="goal",
        team_id="home",
        primary_player_id="scorer",
        secondary_player_id="assister",
        xg=0.40,
    )
    p_dv, s_dv, err, coh = compute_event_delta_v(ev_assisted, profile)
    assert p_dv == pytest.approx(0.60 + 0.30 * 0.40, abs=1e-9)
    assert s_dv == pytest.approx(0.70 * 0.40, abs=1e-9)
    assert err is False
    assert coh == pytest.approx(0.65, abs=1e-9)

    # Unassisted goal: max(0.55, 1.0 - 0.5 * xg)
    ev_unassisted_low_xg = NormalizedEvent(
        event_id="xg2",
        match_id="m1",
        sport="football",
        clock_minute=12.0,
        event_type="goal",
        team_id="home",
        primary_player_id="scorer",
        secondary_player_id=None,
        xg=0.20,
    )
    p_dv, s_dv, _, _ = compute_event_delta_v(ev_unassisted_low_xg, profile)
    assert p_dv == pytest.approx(0.90, abs=1e-9)
    assert s_dv == 0.0

    # Unassisted tap-in capped at minimum 0.55 when xg=0.96 (1 - 0.48 = 0.52 -> 0.55)
    ev_unassisted_tapin = NormalizedEvent(
        event_id="xg3",
        match_id="m1",
        sport="football",
        clock_minute=15.0,
        event_type="goal",
        team_id="home",
        primary_player_id="scorer",
        secondary_player_id=None,
        xg=0.96,
    )
    p_dv, s_dv, _, _ = compute_event_delta_v(ev_unassisted_tapin, profile)
    assert p_dv == pytest.approx(0.55, abs=1e-9)
    assert s_dv == 0.0

    # Saved shot: shooter gets -0.50*xg, GK gets +0.85*xg
    ev_saved = NormalizedEvent(
        event_id="xg4",
        match_id="m1",
        sport="football",
        clock_minute=20.0,
        event_type="shot_on_target_saved",
        team_id="home",
        primary_player_id="shooter",
        secondary_player_id="gk",
        xg=0.50,
    )
    p_dv, s_dv, _, _ = compute_event_delta_v(ev_saved, profile)
    assert p_dv == pytest.approx(-0.25, abs=1e-9)
    assert s_dv == pytest.approx(0.425, abs=1e-9)

    # Off-target missed shot (no GK): shooter gets -0.50*xg, secondary=0.0
    ev_missed = NormalizedEvent(
        event_id="xg5",
        match_id="m1",
        sport="football",
        clock_minute=22.0,
        event_type="big_chance_missed",
        team_id="home",
        primary_player_id="shooter",
        secondary_player_id=None,
        xg=0.40,
    )
    p_dv, s_dv, _, _ = compute_event_delta_v(ev_missed, profile)
    assert p_dv == pytest.approx(-0.20, abs=1e-9)
    assert s_dv == 0.0


def test_layer1_basketball_shot_ep_and_xt_grid_fallback() -> None:
    """Verify Priority 1 basketball shot_ep and Priority 2 xt_grid coordinate lookup + fallback."""
    b_profile = load_profile("basketball")

    # shot_ep resolution for made/missed FG2, FG3, FT
    ev_fg2 = NormalizedEvent(
        event_id="ep1",
        match_id="b1",
        sport="basketball",
        clock_minute=5.0,
        event_type="fg2_made",
        team_id="LAL",
        primary_player_id="p1",
        secondary_player_id="p2",
        shot_ep=1.15,
    )
    p_dv, s_dv, _, _ = compute_event_delta_v(ev_fg2, b_profile)
    assert p_dv == pytest.approx(2.0 - 1.15, abs=1e-9)
    assert s_dv == pytest.approx(0.70, abs=1e-9)

    ev_fg3 = NormalizedEvent(
        event_id="ep2",
        match_id="b1",
        sport="basketball",
        clock_minute=6.0,
        event_type="fg3_made",
        team_id="LAL",
        primary_player_id="p1",
        secondary_player_id="p2",
        shot_ep=1.08,
    )
    p_dv, s_dv, _, _ = compute_event_delta_v(ev_fg3, b_profile)
    assert p_dv == pytest.approx(3.0 - 1.08, abs=1e-9)
    assert s_dv == pytest.approx(0.85, abs=1e-9)

    ev_ft = NormalizedEvent(
        event_id="ep3",
        match_id="b1",
        sport="basketball",
        clock_minute=7.0,
        event_type="ft_made",
        team_id="LAL",
        primary_player_id="p1",
        shot_ep=0.78,
    )
    p_dv, s_dv, _, _ = compute_event_delta_v(ev_ft, b_profile)
    assert p_dv == pytest.approx(1.0 - 0.78, abs=1e-9)
    assert s_dv == 0.0

    ev_miss = NormalizedEvent(
        event_id="ep4",
        match_id="b1",
        sport="basketball",
        clock_minute=8.0,
        event_type="fg3_missed",
        team_id="LAL",
        primary_player_id="p1",
        shot_ep=1.05,
    )
    p_dv, _, _, _ = compute_event_delta_v(ev_miss, b_profile)
    assert p_dv == pytest.approx(-1.05, abs=1e-9)

    # Priority 2: xT grid lookup on [0, 100] x [0, 100]
    f_profile = copy.deepcopy(load_profile("football"))
    f_profile["xt_grid"] = [
        [0.01, 0.02, 0.05, 0.10],
        [0.02, 0.04, 0.12, 0.25],
        [0.02, 0.04, 0.12, 0.25],
        [0.01, 0.02, 0.05, 0.10],
    ]
    # start=(10, 10) -> col 0, row 0 -> 0.01; end=(90, 40) -> col 3, row 1 -> 0.25
    ev_xt = NormalizedEvent(
        event_id="xt1",
        match_id="f1",
        sport="football",
        clock_minute=14.0,
        event_type="progressive_pass",
        team_id="home",
        primary_player_id="p1",
        x_start=10.0,
        y_start=10.0,
        x_end=90.0,
        y_end=40.0,
    )
    p_dv, _, _, _ = compute_event_delta_v(ev_xt, f_profile)
    assert p_dv == pytest.approx(0.24, abs=1e-9)

    # Out-of-bounds coordinates fall back to Priority 3 static table (progressive_pass = 0.04)
    ev_oob = NormalizedEvent(
        event_id="xt2",
        match_id="f1",
        sport="football",
        clock_minute=15.0,
        event_type="progressive_pass",
        team_id="home",
        primary_player_id="p1",
        x_start=-5.0,
        y_start=10.0,
        x_end=90.0,
        y_end=40.0,
    )
    p_dv_oob, _, _, _ = compute_event_delta_v(ev_oob, f_profile)
    assert p_dv_oob == pytest.approx(0.04, abs=1e-9)


def test_layer2_leverage_symmetry_overtime_clamp_and_clipping() -> None:
    """Verify L(t) symmetry, kickoff baseline, overtime tau=0 clamp, and [0.45, 2.00] bounds."""
    fb = load_profile("football")
    bb = load_profile("basketball")

    # Kickoff baseline ~ 1.00
    assert compute_leverage(0, 0, 0.0, fb) == pytest.approx(1.0, abs=0.01)
    assert compute_leverage(0, 0, 0.0, bb) == pytest.approx(1.0, abs=0.01)

    # Strictly symmetric for leading vs trailing team
    for s_a, s_b, t, prof in [
        (3, 1, 65.0, fb),
        (0, 2, 30.0, fb),
        (98, 92, 41.0, bb),
        (55, 70, 28.0, bb),
    ]:
        assert compute_leverage(s_a, s_b, t, prof) == pytest.approx(
            compute_leverage(s_b, s_a, t, prof), abs=1e-12
        )

    # Overtime clamp: tau = 0.0 for all clock_minute >= t_reg
    assert compute_leverage(1, 1, 90.0, fb) == pytest.approx(
        compute_leverage(1, 1, 118.0, fb), abs=1e-12
    )
    assert compute_leverage(105, 102, 48.0, bb) == pytest.approx(
        compute_leverage(105, 102, 53.0, bb), abs=1e-12
    )

    # Clipping at upper bound (2.00) and lower bound (0.45)
    assert compute_leverage(1, 1, 89.0, fb) == pytest.approx(2.00, abs=1e-9)
    assert compute_leverage(10, 0, 88.0, fb) == pytest.approx(0.45, abs=1e-9)
    assert compute_leverage(100, 100, 47.5, bb) == pytest.approx(1.50, abs=1e-9)
    assert compute_leverage(140, 80, 46.0, bb) == pytest.approx(0.70, abs=1e-9)


def test_layer3_asymmetric_error_penalty() -> None:
    """Verify lambda_err = 1.35 applies exclusively to negative is_unforced_error events."""
    assert compute_event_impact(-0.50, 1.20, True, 1.35) == pytest.approx(
        1.35 * 1.20 * -0.50, abs=1e-9
    )
    # Negative event NOT flagged is_unforced_error (e.g. big_chance_missed) is NOT amplified
    assert compute_event_impact(-0.50, 1.20, False, 1.35) == pytest.approx(
        1.20 * -0.50, abs=1e-9
    )
    # Positive delta_v is never amplified
    assert compute_event_impact(0.50, 1.20, True, 1.35) == pytest.approx(
        1.20 * 0.50, abs=1e-9
    )


def test_layer4_cohesion_bonus_clipping_and_on_pitch_exclusivity() -> None:
    """Verify C_i(t) clipping at +/- 0.80*sigma_role and credit only to on-pitch players."""
    sigma_mid = 0.45
    gamma_fb = 0.12
    cap = 0.80 * sigma_mid  # 0.36

    assert compute_cohesion_bonus(100.0, gamma_fb, sigma_mid) == pytest.approx(cap, abs=1e-9)
    assert compute_cohesion_bonus(-100.0, gamma_fb, sigma_mid) == pytest.approx(-cap, abs=1e-9)
    assert compute_cohesion_bonus(1.0, gamma_fb, sigma_mid) == pytest.approx(0.12, abs=1e-9)

    home, away = _make_football_lineups()
    engine = MatchRatingEngine("coh_1", "football", home, away)
    # Home scores a goal (affects_cohesion=True, cohesion_val=0.65)
    engine.process_event(
        NormalizedEvent(
            event_id="c1",
            match_id="coh_1",
            sport="football",
            clock_minute=10.0,
            event_type="goal",
            team_id="home_fc",
            primary_player_id="h_fwd1",
            score_home=1,
            score_away=0,
            is_home_team=True,
        )
    )
    lev = compute_leverage(1, 0, 10.0, engine.profile)
    expected_team_net = lev * 0.65

    assert engine._players["h_gk"].team_net_on == pytest.approx(expected_team_net, abs=1e-9)
    assert engine._players["h_mid1"].team_net_on == pytest.approx(expected_team_net, abs=1e-9)
    assert engine._players["a_gk"].team_net_on == pytest.approx(-expected_team_net, abs=1e-9)
    # Bench player must NOT receive on-pitch cohesion
    assert engine._players["h_sub1"].team_net_on == 0.0
    assert engine._players["h_sub1"].is_on_pitch is False


def test_layer6_display_gate_and_provisional_flag() -> None:
    """Verify display gate (m=0, event_count=0 -> 6.0, has_participated=False) and m_prov."""
    home, away = _make_football_lineups()
    fb_engine = MatchRatingEngine("gate_fb", "football", home, away)
    fb_engine.process_event(
        NormalizedEvent(
            event_id="tick80",
            match_id="gate_fb",
            sport="football",
            clock_minute=80.0,
            event_type="clock_tick",
            team_id="home_fc",
        )
    )
    snap = fb_engine.get_snapshot()
    bench = snap["players"]["h_sub1"]
    assert bench["rating"] == 6.0
    assert bench["has_participated"] is False
    assert bench["is_provisional"] is True
    assert bench["minutes_played"] == 0.0

    # Sub enters at 80.0 -> at 88.0 has 8.0 min (< 15.0 m_prov)
    fb_engine.process_event(
        NormalizedEvent(
            event_id="sub_80",
            match_id="gate_fb",
            sport="football",
            clock_minute=80.0,
            event_type="sub_in",
            team_id="home_fc",
            primary_player_id="h_sub1",
        )
    )
    fb_engine.process_event(
        NormalizedEvent(
            event_id="tick88",
            match_id="gate_fb",
            sport="football",
            clock_minute=88.0,
            event_type="clock_tick",
            team_id="home_fc",
        )
    )
    sub_88 = fb_engine.get_snapshot()["players"]["h_sub1"]
    assert sub_88["has_participated"] is True
    assert sub_88["is_provisional"] is True
    assert sub_88["minutes_played"] == 8.0

    # Starters at 88.0 (>= 15.0) are no longer provisional
    assert fb_engine.get_snapshot()["players"]["h_mid1"]["is_provisional"] is False

    # Basketball m_prov = 6.0
    b_home, b_away = _make_basketball_lineups()
    bb_engine = MatchRatingEngine("gate_bb", "basketball", b_home, b_away)
    bb_engine.process_event(
        NormalizedEvent(
            event_id="bb_t5",
            match_id="gate_bb",
            sport="basketball",
            clock_minute=5.0,
            event_type="clock_tick",
            team_id="LAL",
        )
    )
    assert bb_engine.get_snapshot()["players"]["h_g1"]["is_provisional"] is True
    bb_engine.process_event(
        NormalizedEvent(
            event_id="bb_t6",
            match_id="gate_bb",
            sport="basketball",
            clock_minute=6.0,
            event_type="clock_tick",
            team_id="LAL",
        )
    )
    assert bb_engine.get_snapshot()["players"]["h_g1"]["is_provisional"] is False


# ---------------------------------------------------------------------------
# 3. Engine Consistency, Minutes Tracking & Performance
# ---------------------------------------------------------------------------


def test_engine_duplicate_event_id_idempotency() -> None:
    """Verify duplicate event_id with action='add' is ignored and returns duplicate=True."""
    home, away = _make_football_lineups()
    engine = MatchRatingEngine("dup_1", "football", home, away)

    ev = NormalizedEvent(
        event_id="ev_100",
        match_id="dup_1",
        sport="football",
        clock_minute=25.0,
        event_type="goal",
        team_id="home_fc",
        primary_player_id="h_fwd1",
        secondary_player_id="h_mid1",
        score_home=1,
        score_away=0,
        is_home_team=True,
        xg=0.35,
    )
    first = engine.process_event(ev)
    assert first.get("duplicate") is None
    assert "h_fwd1" in first["players"]
    snap_after_first = copy.deepcopy(engine.get_snapshot())

    second = engine.process_event(ev)
    assert second["duplicate"] is True
    assert second["players"] == {}
    assert engine.get_snapshot() == snap_after_first


def test_engine_var_reversal_update_and_out_of_order_replay_determinism() -> None:
    """
    Verify delete, update, and out-of-order add replay match a fresh chronological
    replay to within 1e-9 across all player state fields.
    """
    home, away = _make_football_lineups()
    live_eng = MatchRatingEngine("var_1", "football", home, away)

    e1 = NormalizedEvent(
        event_id="e1",
        match_id="var_1",
        sport="football",
        clock_minute=10.0,
        event_type="key_pass",
        team_id="home_fc",
        primary_player_id="h_mid1",
        score_home=0,
        score_away=0,
        is_home_team=True,
    )
    e2_goal = NormalizedEvent(
        event_id="e2",
        match_id="var_1",
        sport="football",
        clock_minute=30.0,
        event_type="goal",
        team_id="home_fc",
        primary_player_id="h_fwd1",
        secondary_player_id="h_mid1",
        score_home=1,
        score_away=0,
        is_home_team=True,
        xg=0.45,
    )
    e3 = NormalizedEvent(
        event_id="e3",
        match_id="var_1",
        sport="football",
        clock_minute=55.0,
        event_type="tackle_won",
        team_id="away_fc",
        primary_player_id="a_def1",
        score_home=1,
        score_away=0,
        is_home_team=False,
    )
    e4_sub_out = NormalizedEvent(
        event_id="e4",
        match_id="var_1",
        sport="football",
        clock_minute=60.0,
        event_type="sub_in",
        team_id="home_fc",
        primary_player_id="h_sub1",
        secondary_player_id="h_mid2",
        score_home=1,
        score_away=0,
        is_home_team=True,
    )
    # Out-of-order event at minute 20.0 inserted AFTER minute 60.0
    e5_ooo = NormalizedEvent(
        event_id="e5",
        match_id="var_1",
        sport="football",
        clock_minute=20.0,
        event_type="interception",
        team_id="home_fc",
        primary_player_id="h_mid2",
        score_home=0,
        score_away=0,
        is_home_team=True,
    )

    live_eng.process_event(e1)
    live_eng.process_event(e2_goal)
    live_eng.process_event(e3)
    live_eng.process_event(e4_sub_out)
    live_eng.process_event(e5_ooo)

    # Update e3 (change from tackle_won at 1-0 to error_leading_to_shot at 0-0)
    e3_updated = NormalizedEvent(
        event_id="e3",
        match_id="var_1",
        sport="football",
        clock_minute=55.0,
        event_type="error_leading_to_shot",
        team_id="away_fc",
        primary_player_id="a_def1",
        score_home=0,
        score_away=0,
        is_home_team=False,
        action="update",
    )
    live_eng.process_event(e3_updated)

    # VAR disallows goal e2 -> delete
    e2_deleted = NormalizedEvent(
        event_id="e2",
        match_id="var_1",
        sport="football",
        clock_minute=30.0,
        event_type="goal",
        team_id="home_fc",
        action="delete",
    )
    del_payload = live_eng.process_event(e2_deleted)
    assert "h_fwd1" in del_payload["players"]
    assert "h_mid1" in del_payload["players"]

    # Deleting non-existent event is a safe no-op
    noop_del = live_eng.process_event(
        NormalizedEvent(
            event_id="nonexistent",
            match_id="var_1",
            sport="football",
            clock_minute=55.0,
            event_type="goal",
            team_id="home_fc",
            action="delete",
        )
    )
    assert noop_del["players"] == {}

    # Fresh chronological engine with final surviving events
    fresh_eng = MatchRatingEngine("var_1", "football", home, away)
    e3_clean = NormalizedEvent(
        event_id="e3",
        match_id="var_1",
        sport="football",
        clock_minute=55.0,
        event_type="error_leading_to_shot",
        team_id="away_fc",
        primary_player_id="a_def1",
        score_home=0,
        score_away=0,
        is_home_team=False,
    )
    for ev in (e1, e5_ooo, e3_clean, e4_sub_out):
        fresh_eng.process_event(ev)

    live_snap = live_eng.get_snapshot()
    fresh_snap = fresh_eng.get_snapshot()
    assert live_snap["clock_minute"] == fresh_snap["clock_minute"]
    assert live_snap["leverage"] == fresh_snap["leverage"]

    for pid in live_eng._players:
        lp = live_eng._players[pid]
        fp = fresh_eng._players[pid]
        assert lp.cum_impact == pytest.approx(fp.cum_impact, abs=1e-9)
        assert lp.team_net_on == pytest.approx(fp.team_net_on, abs=1e-9)
        assert lp.minutes_played == pytest.approx(fp.minutes_played, abs=1e-9)
        assert lp.z_score == pytest.approx(fp.z_score, abs=1e-9)
        assert lp.rating == pytest.approx(fp.rating, abs=1e-9)
        assert lp.is_on_pitch == fp.is_on_pitch
        assert lp.event_count == fp.event_count
        assert lp.top_positive == fp.top_positive
        assert lp.top_negative == fp.top_negative


def test_engine_active_minutes_red_card_clock_tick_and_finalize() -> None:
    """Verify starter, sub_in->sub_out, red_card freeze, clock_tick, and finalize."""
    home, away = _make_football_lineups()
    engine = MatchRatingEngine("min_1", "football", home, away)

    # Starter h_mid1 red card at 35.0 -> freezes minutes at 35.0 & removes from _on_pitch
    engine.process_event(
        NormalizedEvent(
            event_id="rc1",
            match_id="min_1",
            sport="football",
            clock_minute=35.0,
            event_type="red_card",
            team_id="home_fc",
            primary_player_id="h_mid1",
            is_home_team=True,
        )
    )
    assert engine._players["h_mid1"].is_on_pitch is False
    assert engine._players["h_mid1"].minutes_played == pytest.approx(35.0)
    assert "h_mid1" not in engine._on_pitch["home_fc"]

    # Subsequent goal at 50.0 should NOT credit cohesion to red-carded h_mid1
    engine.process_event(
        NormalizedEvent(
            event_id="g50",
            match_id="min_1",
            sport="football",
            clock_minute=50.0,
            event_type="goal",
            team_id="home_fc",
            primary_player_id="h_fwd1",
            score_home=1,
            score_away=0,
            is_home_team=True,
        )
    )
    assert engine._players["h_mid1"].team_net_on == 0.0
    assert engine._players["h_fwd1"].team_net_on > 0.0

    # Bench h_sub1 subs in for starter h_mid2 at 62.0
    engine.process_event(
        NormalizedEvent(
            event_id="sub62",
            match_id="min_1",
            sport="football",
            clock_minute=62.0,
            event_type="sub_in",
            team_id="home_fc",
            primary_player_id="h_sub1",
            secondary_player_id="h_mid2",
            score_home=1,
            score_away=0,
            is_home_team=True,
        )
    )
    assert engine._players["h_mid2"].is_on_pitch is False
    assert engine._players["h_mid2"].minutes_played == pytest.approx(62.0)
    assert engine._players["h_sub1"].is_on_pitch is True

    # Bench h_sub1 subs out at 80.0 -> 18.0 minutes played
    engine.process_event(
        NormalizedEvent(
            event_id="sub80",
            match_id="min_1",
            sport="football",
            clock_minute=80.0,
            event_type="sub_out",
            team_id="home_fc",
            primary_player_id="h_sub1",
            score_home=1,
            score_away=0,
            is_home_team=True,
        )
    )
    assert engine._players["h_sub1"].is_on_pitch is False
    assert engine._players["h_sub1"].minutes_played == pytest.approx(18.0)

    # clock_tick at 85.0 updates effective minutes without mutating base minutes_played of on-pitch starter
    tick_payload = engine.process_event(
        NormalizedEvent(
            event_id="tick85",
            match_id="min_1",
            sport="football",
            clock_minute=85.0,
            event_type="clock_tick",
            team_id="home_fc",
            score_home=1,
            score_away=0,
            is_home_team=True,
        )
    )
    assert "h_fwd1" in tick_payload["players"]
    assert tick_payload["players"]["h_fwd1"]["minutes_played"] == 85.0
    assert engine._players["h_fwd1"].minutes_played == 0.0  # Not mutated until finalize/sub_out
    assert "h_mid1" not in tick_payload["players"]  # Off pitch

    # finalize at 94.0 freezes active minutes for all on-pitch players
    final_snap = engine.finalize(end_minute=94.0)
    assert final_snap["clock_minute"] == 94.0
    assert final_snap["players"]["h_fwd1"]["minutes_played"] == 94.0
    assert engine._players["h_fwd1"].minutes_played == pytest.approx(94.0)
    assert final_snap["players"]["h_mid1"]["minutes_played"] == 35.0
    assert final_snap["players"]["h_mid2"]["minutes_played"] == 62.0
    assert final_snap["players"]["h_sub1"]["minutes_played"] == 18.0


def test_engine_top_positive_and_top_negative_max_3_ordering() -> None:
    """Verify top_positive (max 3, desc) and top_negative (max 3, asc) ordering."""
    home, away = _make_football_lineups()
    engine = MatchRatingEngine("attr_1", "football", home, away)

    pos_events = [
        ("p1", 5.0, "ball_recovery"),       # 0.025
        ("p2", 10.0, "progressive_pass"),   # 0.04
        ("p3", 15.0, "key_pass"),           # 0.11
        ("p4", 20.0, "big_chance_created"), # 0.26
        ("p5", 25.0, "goal"),               # 0.65
    ]
    neg_events = [
        ("n1", 30.0, "turnover_midfield"),     # -0.04 * 1.35
        ("n2", 35.0, "yellow_card"),           # -0.08 * 1.35
        ("n3", 40.0, "big_chance_missed"),     # -0.22
        ("n4", 45.0, "error_leading_to_shot"), # -0.25 * 1.35
        ("n5", 50.0, "penalty_conceded"),      # -0.70 * 1.35
    ]
    for eid, minute, etype in pos_events + neg_events:
        engine.process_event(
            NormalizedEvent(
                event_id=eid,
                match_id="attr_1",
                sport="football",
                clock_minute=minute,
                event_type=etype,
                team_id="home_fc",
                primary_player_id="h_mid1",
                is_home_team=True,
            )
        )

    bd = engine.get_snapshot()["players"]["h_mid1"]["breakdown"]
    assert len(bd["positive"]) == 3
    assert len(bd["negative"]) == 3

    pos_impacts = [item["impact"] for item in bd["positive"]]
    neg_impacts = [item["impact"] for item in bd["negative"]]
    assert pos_impacts == sorted(pos_impacts, reverse=True)
    assert neg_impacts == sorted(neg_impacts)
    # Highest 3 positives: goal, big_chance_created, key_pass
    assert bd["positive"][0]["minute"] == 25.0
    assert bd["positive"][1]["minute"] == 20.0
    assert bd["positive"][2]["minute"] == 15.0
    # Most negative 3: penalty_conceded, error_leading_to_shot, big_chance_missed
    assert bd["negative"][0]["minute"] == 50.0
    assert bd["negative"][1]["minute"] == 45.0
    assert bd["negative"][2]["minute"] == 40.0


def _benchmark_replay_ms(num_events: int, repeats: int = 3) -> float:
    home, away = _make_basketball_lineups()
    engine = MatchRatingEngine(f"perf_{num_events}", "basketball", home, away)
    player_ids = ["h_g1", "h_g2", "h_f1", "h_c1", "a_g1", "a_g2", "a_f1", "a_c1"]
    event_types = ["fg2_made", "fg3_missed", "defensive_rebound", "steal", "turnover_live_ball"]
    for i in range(num_events - 1):
        pid = player_ids[i % len(player_ids)]
        is_home = pid.startswith("h_")
        engine.process_event(
            NormalizedEvent(
                event_id=f"perf_ev_{i}",
                match_id=f"perf_{num_events}",
                sport="basketball",
                clock_minute=round((i / num_events) * 48.0, 4),
                event_type=event_types[i % len(event_types)],
                team_id="LAL" if is_home else "BOS",
                primary_player_id=pid,
                score_home=50 + (i % 40),
                score_away=50 + ((i + 3) % 40),
                is_home_team=is_home,
            )
        )
    # Trigger deterministic full replay via delete / update
    samples: list[float] = []
    for r in range(repeats):
        ev = NormalizedEvent(
            event_id="perf_ev_0",
            match_id=f"perf_{num_events}",
            sport="basketball",
            clock_minute=0.0,
            event_type="fg2_made",
            team_id="LAL",
            primary_player_id="h_g1",
            action="delete" if r == 0 else "update",
        )
        t0 = time.perf_counter()
        engine.process_event(ev)
        samples.append((time.perf_counter() - t0) * 1000.0)
    return min(samples)


def test_engine_replay_performance_benchmark() -> None:
    """Measure full replay timing for 1,500 and 2,000 events and assert < 50 ms."""
    ms_1500 = _benchmark_replay_ms(1500)
    ms_2000 = _benchmark_replay_ms(2000)
    print(f"\n[CIR PERF] 1,500-event full replay: {ms_1500:.3f} ms | 2,000-event full replay: {ms_2000:.3f} ms")
    assert ms_1500 < 50.0
    assert ms_2000 < 50.0


# ---------------------------------------------------------------------------
# 4. Football & NBA Adapters (adapter.py)
# ---------------------------------------------------------------------------


def test_football_adapter_statsbomb_opta_event_only_and_stoppage_time() -> None:
    """Verify coordinate-rich StatsBomb/Opta, event-only payloads, and stoppage time."""
    # StatsBomb 120x80 coordinates + nested shot xG
    sb_raw = {
        "sport": "football",
        "id": "sb-1",
        "source": "statsbomb",
        "clock": "45'+2'",
        "type": {"name": "Pass"},
        "event_type": "key_pass",
        "team_id": "t_home",
        "player": {"id": "p10"},
        "location": [60.0, 40.0],
        "pass": {"end_location": [90.0, 60.0]},
        "score_home": 1,
        "score_away": 0,
    }
    sb_events = to_normalized_events(sb_raw, match_id="m_fb", home_team_id="t_home", away_team_id="t_away")
    assert len(sb_events) == 1
    ev = sb_events[0]
    assert ev.clock_minute == 47.0
    assert ev.event_type == "key_pass"
    assert ev.x_start == pytest.approx(50.0, abs=1e-2)
    assert ev.y_start == pytest.approx(50.0, abs=1e-2)
    assert ev.x_end == pytest.approx(75.0, abs=1e-2)
    assert ev.y_end == pytest.approx(75.0, abs=1e-2)

    # Opta 0..100 coordinates & stoppage time 90'+4'
    opta_raw = {
        "sport": "soccer",
        "event_id": "opta-2",
        "clock": {"displayValue": "90'+4'"},
        "event_type": "goal",
        "team_id": "t_away",
        "primary_player_id": "p9",
        "assist_player_id": "p7",
        "xg": 0.42,
        "x_start": 88.0,
        "y_start": 50.0,
        "score_home": 1,
        "score_away": 1,
    }
    opta_events = to_normalized_events(opta_raw, match_id="m_fb", home_team_id="t_home", away_team_id="t_away")
    assert len(opta_events) == 1
    oev = opta_events[0]
    assert oev.clock_minute == 94.0
    assert oev.is_home_team is False
    assert oev.xg == pytest.approx(0.42, abs=1e-4)
    assert oev.x_start == 88.0
    assert oev.y_start == 50.0
    assert oev.secondary_player_id == "p7"

    # Event-only payload without coordinates
    eo_raw = {
        "sport": "epl",
        "id": "eo-3",
        "minute": 63,
        "type": "interception",
        "team_id": "t_home",
        "player_id": "p4",
    }
    eo_events = to_normalized_events(eo_raw, match_id="m_fb", home_team_id="t_home", away_team_id="t_away")
    assert len(eo_events) == 1
    assert eo_events[0].x_start is None
    assert eo_events[0].event_type == "interception"


def test_football_adapter_shot_xg_thresholds_subs_var_and_dispatch() -> None:
    """Verify routine vs big-chance missed shots, combined subs, VAR delete, and dispatch errors."""
    # Routine low-xG missed shot -> "shot_missed" (NOT "big_chance_missed")
    low_xg_shot = football_event_to_events(
        {
            "id": "sh1",
            "minute": 18,
            "type": "missed_shot",
            "team_id": "h",
            "player_id": "p9",
            "xg": 0.08,
        },
        match_id="m1",
        home_team_id="h",
        away_team_id="a",
    )
    assert len(low_xg_shot) == 1
    assert low_xg_shot[0].event_type == "shot_missed"

    # High-xG (>= 0.30) missed shot -> "big_chance_missed"
    high_xg_shot = football_event_to_events(
        {
            "id": "sh2",
            "minute": 24,
            "type": "missed_shot",
            "team_id": "h",
            "player_id": "p9",
            "xg": 0.35,
        },
        match_id="m1",
        home_team_id="h",
        away_team_id="a",
    )
    assert len(high_xg_shot) == 1
    assert high_xg_shot[0].event_type == "big_chance_missed"

    # Combined substitution -> sub_out + sub_in
    sub_events = football_event_to_events(
        {
            "id": "sub_1",
            "minute": 67,
            "type": "substitution",
            "team_id": "h",
            "player_in": "p18",
            "player_out": "p8",
        },
        match_id="m1",
        home_team_id="h",
        away_team_id="a",
    )
    assert [e.event_type for e in sub_events] == ["sub_out", "sub_in"]
    assert sub_events[0].primary_player_id == "p8"
    assert sub_events[0].event_id == "sub_1:sub_out"
    assert sub_events[1].primary_player_id == "p18"
    assert sub_events[1].event_id == "sub_1:sub_in"

    # VAR var_disallowed / deleted -> action="delete"
    var_del = football_event_to_events(
        {
            "id": "g_var",
            "minute": 75,
            "type": "goal",
            "team_id": "h",
            "player_id": "p9",
            "var_disallowed": True,
        },
        match_id="m1",
        home_team_id="h",
        away_team_id="a",
    )
    assert var_del[0].action == "delete"

    deleted_flag = football_event_to_events(
        {
            "id": "g_del",
            "minute": 76,
            "type": "goal",
            "team_id": "h",
            "player_id": "p9",
            "deleted": True,
        },
        match_id="m1",
        home_team_id="h",
        away_team_id="a",
    )
    assert deleted_flag[0].action == "delete"

    # Unsupported sport raises ValueError
    with pytest.raises(ValueError):
        to_normalized_events({"sport": "curling", "id": "1"})


def test_nba_espn_adapter_play_mappings_coords_and_ot_clock() -> None:
    """Verify all ESPN NBA play mappings, sentinel coordinate filtering, and OT clock math."""
    ath_team = {
        "101": "home_t",
        "102": "home_t",
        "201": "away_t",
        "202": "away_t",
    }

    # OT clock math: period=5, "2:30" -> 48.0 + (5.0 - 2.5) = 50.5
    assert espn_nba_clock_to_minute(5, "2:30") == 50.5
    assert espn_nba_clock_to_minute(1, "12:00") == 0.0
    assert espn_nba_clock_to_minute(4, "0:00") == 48.0

    # 3PT made with assist + valid coordinates (25, 10) -> (50.0, 20.0)
    fg3_evs = espn_nba_play_to_events(
        {
            "id": "p_fg3",
            "period": {"number": 5},
            "clock": {"displayValue": "2:30"},
            "team": {"id": "home_t"},
            "type": {"text": "Jump Shot"},
            "text": "Player 101 makes 26-foot three point jumper (Player 102 assists)",
            "scoringPlay": True,
            "shootingPlay": True,
            "pointsAttempted": 3,
            "homeScore": 110,
            "awayScore": 108,
            "coordinate": {"x": 25, "y": 10},
            "participants": [{"athlete": {"id": "101"}}, {"athlete": {"id": "102"}}],
        },
        "nba_1",
        "home_t",
        "away_t",
        ath_team,
    )
    assert len(fg3_evs) == 1
    assert fg3_evs[0].event_type == "fg3_made"
    assert fg3_evs[0].clock_minute == 50.5
    assert fg3_evs[0].primary_player_id == "101"
    assert fg3_evs[0].secondary_player_id == "102"
    assert fg3_evs[0].x_start == 50.0
    assert fg3_evs[0].y_start == 20.0

    # 2PT made with assist + sentinel coordinates (-214748340 -> None)
    fg2_evs = espn_nba_play_to_events(
        {
            "id": "p_fg2",
            "period": {"number": 1},
            "clock": {"displayValue": "10:00"},
            "team": {"id": "home_t"},
            "type": {"text": "Layup Shot"},
            "text": "Player 101 makes layup (Player 102 assists)",
            "scoringPlay": True,
            "shootingPlay": True,
            "pointsAttempted": 2,
            "coordinate": {"x": -214748340, "y": -214748340},
            "participants": [{"athlete": {"id": "101"}}, {"athlete": {"id": "102"}}],
        },
        "nba_1",
        "home_t",
        "away_t",
        ath_team,
    )
    assert len(fg2_evs) == 1
    assert fg2_evs[0].event_type == "fg2_made"
    assert fg2_evs[0].x_start is None
    assert fg2_evs[0].y_start is None

    # Missed shot with block -> fg2_missed + opposing block
    blk_evs = espn_nba_play_to_events(
        {
            "id": "p_blk",
            "period": {"number": 2},
            "clock": {"displayValue": "6:00"},
            "team": {"id": "home_t"},
            "type": {"text": "Driving Layup"},
            "text": "Player 201 blocks Player 101's layup",
            "scoringPlay": False,
            "shootingPlay": True,
            "pointsAttempted": 2,
            "participants": [{"athlete": {"id": "101"}}, {"athlete": {"id": "201"}}],
        },
        "nba_1",
        "home_t",
        "away_t",
        ath_team,
    )
    assert [e.event_type for e in blk_evs] == ["fg2_missed", "block"]
    assert blk_evs[0].team_id == "home_t"
    assert blk_evs[1].team_id == "away_t"
    assert blk_evs[1].primary_player_id == "201"
    assert blk_evs[1].is_home_team is False

    # FT made & FT missed
    ft_made = espn_nba_play_to_events(
        {
            "id": "p_ftm",
            "period": {"number": 2},
            "clock": {"displayValue": "5:00"},
            "team": {"id": "home_t"},
            "type": {"text": "Free Throw 1 of 2"},
            "scoringPlay": True,
            "shootingPlay": True,
            "pointsAttempted": 1,
            "participants": [{"athlete": {"id": "101"}}],
        },
        "nba_1",
        "home_t",
        "away_t",
        ath_team,
    )
    ft_miss = espn_nba_play_to_events(
        {
            "id": "p_ftx",
            "period": {"number": 2},
            "clock": {"displayValue": "5:00"},
            "team": {"id": "home_t"},
            "type": {"text": "Free Throw 2 of 2"},
            "scoringPlay": False,
            "shootingPlay": True,
            "pointsAttempted": 1,
            "participants": [{"athlete": {"id": "101"}}],
        },
        "nba_1",
        "home_t",
        "away_t",
        ath_team,
    )
    assert ft_made[0].event_type == "ft_made"
    assert ft_miss[0].event_type == "ft_missed"

    # Live-ball turnover with steal -> turnover_live_ball + opposing steal
    to_stl = espn_nba_play_to_events(
        {
            "id": "p_tostl",
            "period": {"number": 3},
            "clock": {"displayValue": "4:00"},
            "team": {"id": "home_t"},
            "type": {"text": "Bad Pass Turnover"},
            "text": "Player 101 bad pass (Player 202 steals)",
            "participants": [{"athlete": {"id": "101"}}, {"athlete": {"id": "202"}}],
        },
        "nba_1",
        "home_t",
        "away_t",
        ath_team,
    )
    assert [e.event_type for e in to_stl] == ["turnover_live_ball", "steal"]
    assert to_stl[1].team_id == "away_t"
    assert to_stl[1].primary_player_id == "202"

    # Dead-ball turnover
    to_dead = espn_nba_play_to_events(
        {
            "id": "p_todead",
            "period": {"number": 3},
            "clock": {"displayValue": "3:30"},
            "team": {"id": "home_t"},
            "type": {"text": "Traveling Turnover"},
            "text": "Player 101 traveling",
            "participants": [{"athlete": {"id": "101"}}],
        },
        "nba_1",
        "home_t",
        "away_t",
        ath_team,
    )
    assert [e.event_type for e in to_dead] == ["turnover_dead_ball"]

    # Flagrant, technical, shooting fouls, and charge drawn
    flagrant = espn_nba_play_to_events(
        {
            "id": "p_flg",
            "period": {"number": 3},
            "clock": {"displayValue": "3:00"},
            "team": {"id": "away_t"},
            "type": {"text": "Flagrant Foul Type 1"},
            "participants": [{"athlete": {"id": "201"}}],
        },
        "nba_1",
        "home_t",
        "away_t",
        ath_team,
    )
    tech = espn_nba_play_to_events(
        {
            "id": "p_tech",
            "period": {"number": 3},
            "clock": {"displayValue": "2:50"},
            "team": {"id": "away_t"},
            "type": {"text": "Technical Foul"},
            "participants": [{"athlete": {"id": "201"}}],
        },
        "nba_1",
        "home_t",
        "away_t",
        ath_team,
    )
    shooting_foul = espn_nba_play_to_events(
        {
            "id": "p_sf",
            "period": {"number": 3},
            "clock": {"displayValue": "2:40"},
            "team": {"id": "away_t"},
            "type": {"text": "Shooting Foul"},
            "participants": [{"athlete": {"id": "201"}}, {"athlete": {"id": "101"}}],
        },
        "nba_1",
        "home_t",
        "away_t",
        ath_team,
    )
    charge = espn_nba_play_to_events(
        {
            "id": "p_chg",
            "period": {"number": 3},
            "clock": {"displayValue": "2:20"},
            "team": {"id": "home_t"},
            "type": {"text": "Offensive Charge Foul"},
            "text": "Player 101 offensive foul (Player 201 draws the charge)",
            "participants": [{"athlete": {"id": "101"}}, {"athlete": {"id": "201"}}],
        },
        "nba_1",
        "home_t",
        "away_t",
        ath_team,
    )
    assert flagrant[0].event_type == "foul_flagrant_tech"
    assert tech[0].event_type == "foul_flagrant_tech"
    assert shooting_foul[0].event_type == "foul_shooting"
    assert shooting_foul[0].secondary_player_id == "101"
    assert charge[0].event_type == "charge_drawn"
    assert charge[0].team_id == "away_t"
    assert charge[0].primary_player_id == "201"

    personal_foul = espn_nba_play_to_events(
        {
            "id": "p_pf",
            "period": {"number": 3},
            "clock": {"displayValue": "2:10"},
            "team": {"id": "home_t"},
            "type": {"text": "Personal Foul"},
            "text": "Player 101 personal foul (Player 201 draws the foul)",
            "participants": [{"athlete": {"id": "101"}}, {"athlete": {"id": "201"}}],
        },
        "nba_1",
        "home_t",
        "away_t",
        ath_team,
    )
    assert len(personal_foul) == 1
    assert personal_foul[0].event_type == "foul_personal"
    assert personal_foul[0].primary_player_id == "101"
    assert personal_foul[0].secondary_player_id == "201"

    # Substitutions (2-participant)
    sub = espn_nba_play_to_events(
        {
            "id": "p_sub",
            "period": {"number": 3},
            "clock": {"displayValue": "2:00"},
            "team": {"id": "home_t"},
            "type": {"text": "Substitution"},
            "text": "Player 102 enters the game for Player 101",
            "participants": [{"athlete": {"id": "102"}}, {"athlete": {"id": "101"}}],
        },
        "nba_1",
        "home_t",
        "away_t",
        ath_team,
    )
    assert [e.event_type for e in sub] == ["sub_out", "sub_in"]
    assert sub[0].primary_player_id == "101"
    assert sub[1].primary_player_id == "102"


def test_nba_hydrate_registers_missing_play_participants() -> None:
    """Verify hydrate_nba_match_from_summary registers play participants absent from boxscore."""
    summary = {
        "header": {
            "competitions": [
                {
                    "competitors": [
                        {"homeAway": "home", "team": {"id": "10", "abbreviation": "LAL"}},
                        {"homeAway": "away", "team": {"id": "20", "abbreviation": "BOS"}},
                    ],
                    "status": {"period": 1, "displayClock": "06:00", "type": {"state": "in"}},
                }
            ]
        },
        "boxscore": {
            "players": [
                {
                    "team": {"id": "10"},
                    "statistics": [
                        {
                            "names": ["MIN", "PTS"],
                            "athletes": [
                                {
                                    "athlete": {"id": "1001", "displayName": "Starter A", "position": {"abbreviation": "G"}},
                                    "starter": True,
                                    "stats": ["6", "5"],
                                }
                            ],
                        }
                    ],
                },
                {
                    "team": {"id": "20"},
                    "statistics": [
                        {
                            "names": ["MIN", "PTS"],
                            "athletes": [
                                {
                                    "athlete": {"id": "2001", "displayName": "Starter B", "position": {"abbreviation": "F"}},
                                    "starter": True,
                                    "stats": ["6", "2"],
                                }
                            ],
                        }
                    ],
                },
            ]
        },
        "plays": [
            {
                "id": "play_missing",
                "period": {"number": 1},
                "clock": {"displayValue": "08:00"},
                "team": {"id": "10"},
                "type": {"text": "Jump Shot"},
                "text": "Mystery Sub makes 25-foot three point jumper",
                "scoringPlay": True,
                "shootingPlay": True,
                "pointsAttempted": 3,
                "homeScore": 3,
                "awayScore": 0,
                "participants": [{"athlete": {"id": "9999"}}],
            }
        ],
    }

    snap = hydrate_nba_match_from_summary("nba_missing_p", summary)
    assert "9999" in snap["players"]
    assert snap["players"]["9999"]["has_participated"] is True
    assert snap["players"]["9999"]["rating"] > 6.0


# ---------------------------------------------------------------------------
# 5. NFL Sanity-Check Vectors, Engine & Adapter End-to-End Verification
# ---------------------------------------------------------------------------


def test_nfl_sanity_check_verification_vectors() -> None:
    """
    Verify all 3 NFL Section 3 Sanity-Check Vectors via math_core and MatchRatingEngine.

    Vector 1 (3-TD QB w/ 2 Costly Picks, QB, m=30.0, S=+1.80):
      E[S] = 0.40, denom = 6.80 * sqrt(40/30) = 7.851964 -> Z = +0.17830 (+0.18)
      R_unrounded = 6.256 -> rounds to 6.3 (spec table prints 6.2; within 0.1).
    Vector 2 (0-TD Shutdown Edge Rusher, EDGE, m=30.0, S=+7.55):
      Z = +1.94, R = 8.3.
    Vector 3 (Elite Clutch QB, QB, m=30.0, S=+16.20):
      Z = +2.01, R = 8.4.
    """
    profile = load_profile("nfl")

    # Vector 1: 3-TD QB w/ 2 Costly Picks (exact 6.256 -> 6.3 rounding vs spec 6.2)
    qb_spec = profile["roles"]["QB"]
    z_qb_mixed = compute_z_score(
        total_impact=1.80,
        minutes_played=30.0,
        mu_role=float(qb_spec["mu"]),
        sigma_role=float(qb_spec["sigma"]),
        t_std=float(profile["t_std"]),
        m_0=float(profile["m_0"]),
    )
    r_qb_mixed = map_z_to_rating(z_qb_mixed)
    assert abs(z_qb_mixed - 0.18) <= 0.01
    assert r_qb_mixed == 6.3
    assert abs(Decimal(str(r_qb_mixed)) - Decimal("6.2")) <= Decimal("0.1")

    # Vectors 2 & 3: within 0.01 on Z and 0.05 on R
    for name, role, minutes, impact, exp_z, exp_r in [
        ("0-TD Shutdown Edge Rusher", "EDGE", 30.0, 7.55, 1.94, 8.3),
        ("Elite Clutch QB", "QB", 30.0, 16.20, 2.01, 8.4),
    ]:
        rspec = profile["roles"][role]
        z_val = compute_z_score(
            total_impact=impact,
            minutes_played=minutes,
            mu_role=float(rspec["mu"]),
            sigma_role=float(rspec["sigma"]),
            t_std=float(profile["t_std"]),
            m_0=float(profile["m_0"]),
        )
        r_val = map_z_to_rating(z_val)
        assert abs(z_val - exp_z) <= 0.01, f"{name}: got Z={z_val}, expected {exp_z}"
        assert abs(r_val - exp_r) <= 0.05, f"{name}: got R={r_val}, expected {exp_r}"

    # Verify MatchRatingEngine _recalculate_player matches all 3 NFL vectors
    for role, minutes, impact, exp_z, exp_r in [
        ("QB", 30.0, 1.80, 0.18, 6.3),
        ("EDGE", 30.0, 7.55, 1.94, 8.3),
        ("QB", 30.0, 16.20, 2.01, 8.4),
    ]:
        h_lu = [{"player_id": "p1", "team_id": "KC", "role": role, "starter": True}]
        a_lu = [{"player_id": "p2", "team_id": "BUF", "role": "DEFAULT", "starter": True}]
        eng = MatchRatingEngine("nfl_gv_eng", "nfl", h_lu, a_lu)
        state = eng._players["p1"]
        state.cum_impact = impact
        state.event_count = 1
        eng._current_clock_minute = minutes
        eng._recalculate_player(state, minutes)
        assert abs(state.z_score - exp_z) <= 0.01
        assert state.rating == exp_r


def test_nfl_role_alias_normalization() -> None:
    """Verify NFL role alias normalization in MatchRatingEngine and adapter.normalize_nfl_role."""
    home = [
        {"player_id": "p_ot", "team_id": "KC", "role": "OT", "starter": True},
        {"player_id": "p_lt", "team_id": "KC", "role": "LT", "starter": True},
        {"player_id": "p_fs", "team_id": "KC", "role": "FS", "starter": True},
        {"player_id": "p_ss", "team_id": "KC", "role": "SS", "starter": True},
        {"player_id": "p_de", "team_id": "KC", "role": "DE", "starter": True},
        {"player_id": "p_olb", "team_id": "KC", "role": "OLB", "starter": True},
    ]
    away = [
        {"player_id": "p_dt", "team_id": "BUF", "role": "DT", "starter": True},
        {"player_id": "p_nt", "team_id": "BUF", "role": "NT", "starter": True},
        {"player_id": "p_fb", "team_id": "BUF", "role": "FB", "starter": True},
        {"player_id": "p_unk", "team_id": "BUF", "role": "WATERBOY", "starter": True},
    ]
    engine = MatchRatingEngine("nfl_roles", "nfl", home, away)
    assert engine._players["p_ot"].role == "OL"
    assert engine._players["p_lt"].role == "OL"
    assert engine._players["p_fs"].role == "S"
    assert engine._players["p_ss"].role == "S"
    assert engine._players["p_de"].role == "EDGE"
    assert engine._players["p_olb"].role == "EDGE"
    assert engine._players["p_dt"].role == "IDL"
    assert engine._players["p_nt"].role == "IDL"
    assert engine._players["p_fb"].role == "RB"
    assert engine._players["p_unk"].role == "DEFAULT"

    # Adapter role normalizer
    assert normalize_nfl_role("OT") == "OL"
    assert normalize_nfl_role("LT") == "OL"
    assert normalize_nfl_role("FS") == "S"
    assert normalize_nfl_role("SS") == "S"
    assert normalize_nfl_role("DE") == "EDGE"
    assert normalize_nfl_role("OLB") == "EDGE"
    assert normalize_nfl_role("DT") == "IDL"
    assert normalize_nfl_role("NT") == "IDL"
    assert normalize_nfl_role("FB") == "RB"
    assert normalize_nfl_role("FS/CB") == "S"
    assert normalize_nfl_role(None) == "DEFAULT"


def test_nfl_engine_passing_leverage_asymmetric_errors_ol_and_fourth_down_stop() -> None:
    """
    Verify NFL MatchRatingEngine end-to-end mechanics:
    - pass_td & pass_completion_explosive crediting QB primary + WR secondary
    - garbage-time 24-pt blowout 0.45x leverage suppression vs 4th-quarter 1-score clutch leverage
    - interception_thrown asymmetric error penalty (1.35x) vs pick_six_scored
    - ol_sack_allowed (1.35x error, no cohesion)
    - fourth_down_stop (+2.40 impact + cohesion to on-pitch teammates)
    """
    home, away = _make_nfl_lineups()
    engine = MatchRatingEngine("nfl_e2e", "nfl", home, away)

    # 1. Kickoff explosive completion + pass TD (score 0-0 -> L ~ 1.0)
    lev_kickoff = compute_leverage(0, 0, 0.0, engine.profile)
    assert lev_kickoff == pytest.approx(1.0, abs=0.01)

    engine.process_event(
        NormalizedEvent(
            event_id="nfl_exp",
            match_id="nfl_e2e",
            sport="nfl",
            clock_minute=2.0,
            event_type="pass_completion_explosive",
            team_id="KC",
            primary_player_id="h_qb",
            secondary_player_id="h_wr",
            score_home=0,
            score_away=0,
            is_home_team=True,
        )
    )
    lev_2 = compute_leverage(0, 0, 2.0, engine.profile)
    assert engine._players["h_qb"].cum_impact == pytest.approx(lev_2 * 1.75, abs=1e-9)
    assert engine._players["h_wr"].cum_impact == pytest.approx(lev_2 * 1.50, abs=1e-9)
    assert engine._players["h_ol"].team_net_on == pytest.approx(lev_2 * 1.75, abs=1e-9)

    engine.process_event(
        NormalizedEvent(
            event_id="nfl_td",
            match_id="nfl_e2e",
            sport="nfl",
            clock_minute=5.0,
            event_type="pass_td",
            team_id="KC",
            primary_player_id="h_qb",
            secondary_player_id="h_wr",
            score_home=7,
            score_away=0,
            is_home_team=True,
        )
    )
    lev_5 = compute_leverage(7, 0, 5.0, engine.profile)
    assert engine._players["h_qb"].cum_impact == pytest.approx(lev_2 * 1.75 + lev_5 * 2.60, abs=1e-9)
    assert engine._players["h_wr"].cum_impact == pytest.approx(lev_2 * 1.50 + lev_5 * 2.10, abs=1e-9)

    # 2. Garbage-time 24-pt blowout (0.45x) vs 4th-quarter 1-score clutch leverage
    garbage_eng = MatchRatingEngine("nfl_garbage", "nfl", home, away)
    clutch_eng = MatchRatingEngine("nfl_clutch", "nfl", home, away)

    garbage_upd = garbage_eng.process_event(
        NormalizedEvent(
            event_id="g1",
            match_id="nfl_garbage",
            sport="nfl",
            clock_minute=55.0,
            event_type="pass_completion_explosive",
            team_id="KC",
            primary_player_id="h_qb",
            secondary_player_id="h_wr",
            score_home=31,
            score_away=7,
            is_home_team=True,
        )
    )
    clutch_upd = clutch_eng.process_event(
        NormalizedEvent(
            event_id="c1",
            match_id="nfl_clutch",
            sport="nfl",
            clock_minute=55.0,
            event_type="pass_completion_explosive",
            team_id="KC",
            primary_player_id="h_qb",
            secondary_player_id="h_wr",
            score_home=24,
            score_away=21,
            is_home_team=True,
        )
    )
    assert garbage_upd["leverage"] == 0.45
    assert clutch_upd["leverage"] > 1.5
    assert garbage_eng._players["h_qb"].cum_impact == pytest.approx(0.45 * 1.75, abs=1e-9)
    assert clutch_eng._players["h_qb"].cum_impact > 3.0 * garbage_eng._players["h_qb"].cum_impact

    # 3. interception_thrown (1.35x lambda_err) + pick_six_scored (no lambda_err) + ol_sack_allowed + fourth_down_stop
    err_eng = MatchRatingEngine("nfl_err", "nfl", home, away)
    lev_10 = compute_leverage(14, 14, 10.0, err_eng.profile)
    err_eng.process_event(
        NormalizedEvent(
            event_id="int_t",
            match_id="nfl_err",
            sport="nfl",
            clock_minute=10.0,
            event_type="interception_thrown",
            team_id="KC",
            primary_player_id="h_qb",
            score_home=14,
            score_away=14,
            is_home_team=True,
        )
    )
    err_eng.process_event(
        NormalizedEvent(
            event_id="pick6",
            match_id="nfl_err",
            sport="nfl",
            clock_minute=10.0,
            event_type="pick_six_scored",
            team_id="BUF",
            primary_player_id="a_cb",
            score_home=14,
            score_away=21,
            is_home_team=False,
        )
    )
    lev_p6 = compute_leverage(14, 21, 10.0, err_eng.profile)
    assert err_eng._players["h_qb"].cum_impact == pytest.approx(1.35 * lev_10 * -4.10, abs=1e-9)
    assert err_eng._players["a_cb"].cum_impact == pytest.approx(lev_p6 * 5.80, abs=1e-9)

    # ol_sack_allowed: 1.35x penalty, affects_cohesion=False (team_net_on unchanged)
    net_before_ol = err_eng._players["h_ol"].team_net_on
    err_eng.process_event(
        NormalizedEvent(
            event_id="ol_sack",
            match_id="nfl_err",
            sport="nfl",
            clock_minute=15.0,
            event_type="ol_sack_allowed",
            team_id="KC",
            primary_player_id="h_ol",
            score_home=14,
            score_away=21,
            is_home_team=True,
        )
    )
    lev_15 = compute_leverage(14, 21, 15.0, err_eng.profile)
    assert err_eng._players["h_ol"].cum_impact == pytest.approx(1.35 * lev_15 * -1.45, abs=1e-9)
    assert err_eng._players["h_ol"].team_net_on == pytest.approx(net_before_ol, abs=1e-9)

    # fourth_down_stop: +2.40 impact + cohesion to on-pitch teammates
    cb_net_before = err_eng._players["a_cb"].team_net_on
    qb_net_before = err_eng._players["h_qb"].team_net_on
    err_eng.process_event(
        NormalizedEvent(
            event_id="4th_stop",
            match_id="nfl_err",
            sport="nfl",
            clock_minute=52.0,
            event_type="fourth_down_stop",
            team_id="BUF",
            primary_player_id="a_lb",
            score_home=14,
            score_away=21,
            is_home_team=False,
        )
    )
    lev_52 = compute_leverage(14, 21, 52.0, err_eng.profile)
    assert err_eng._players["a_lb"].cum_impact == pytest.approx(lev_52 * 2.40, abs=1e-9)
    assert err_eng._players["a_cb"].team_net_on == pytest.approx(cb_net_before + lev_52 * 2.40, abs=1e-9)
    assert err_eng._players["h_qb"].team_net_on == pytest.approx(qb_net_before - lev_52 * 2.40, abs=1e-9)


def test_nfl_espn_play_mappings_ot_clock_and_dispatch() -> None:
    """
    Verify ESPN NFL clock conversion (including OT), play mappings (sacks, INT/pick-six,
    fumbles, short vs long FG, DPI vs OPI), and to_normalized_events dispatch.
    """
    assert espn_nfl_clock_to_minute(1, "15:00") == 0.0
    assert espn_nfl_clock_to_minute(4, "0:00") == 60.0
    assert espn_nfl_clock_to_minute(5, "5:00") == 65.0

    ath_team = {
        "qb1": "KC",
        "wr1": "KC",
        "rb1": "KC",
        "k1": "KC",
        "de1": "BUF",
        "lb1": "BUF",
        "cb1": "BUF",
        "s1": "BUF",
    }
    name_to_id = {
        "p. mahomes": "qb1",
        "t. hill": "wr1",
        "i. pacheco": "rb1",
        "h. butker": "k1",
        "g. rousseau": "de1",
        "m. milano": "lb1",
        "t. white": "cb1",
        "m. hyde": "s1",
    }

    # 1. Sack with primary + assisting defender -> sack_taken + opposing sack_made
    sack_evs = espn_nfl_play_to_events(
        {
            "id": "nfl_sack_1",
            "period": {"number": 5},
            "clock": {"displayValue": "5:00"},
            "team": {"id": "KC"},
            "type": {"text": "Sack"},
            "text": "P. Mahomes sacked at KC 18 for -7 yards (G. Rousseau; M. Milano).",
            "homeScore": 24,
            "awayScore": 24,
            "participants": [
                {"athlete": {"id": "qb1"}},
                {"athlete": {"id": "de1"}},
                {"athlete": {"id": "lb1"}},
            ],
        },
        "nfl_m1",
        "KC",
        "BUF",
        ath_team,
        name_to_id,
    )
    assert [e.event_type for e in sack_evs] == ["sack_taken", "sack_made"]
    assert sack_evs[0].clock_minute == 65.0
    assert sack_evs[0].primary_player_id == "qb1"
    assert sack_evs[0].team_id == "KC"
    assert sack_evs[1].team_id == "BUF"
    assert sack_evs[1].primary_player_id == "de1"
    assert sack_evs[1].secondary_player_id == "lb1"
    assert sack_evs[1].is_home_team is False

    # 2. Interception (normal) & Pick-Six
    int_evs = espn_nfl_play_to_events(
        {
            "id": "nfl_int_1",
            "period": {"number": 2},
            "clock": {"displayValue": "4:00"},
            "team": {"id": "KC"},
            "type": {"text": "Pass Interception Return"},
            "text": "P. Mahomes pass deep right INTERCEPTED by T. White at BUF 30.",
            "scoringPlay": False,
            "participants": [{"athlete": {"id": "qb1"}}, {"athlete": {"id": "cb1"}}],
        },
        "nfl_m1",
        "KC",
        "BUF",
        ath_team,
        name_to_id,
    )
    assert [e.event_type for e in int_evs] == ["interception_thrown", "interception_caught"]
    assert int_evs[0].primary_player_id == "qb1"
    assert int_evs[1].primary_player_id == "cb1"
    assert int_evs[1].team_id == "BUF"

    p6_evs = espn_nfl_play_to_events(
        {
            "id": "nfl_p6_1",
            "period": {"number": 3},
            "clock": {"displayValue": "10:00"},
            "team": {"id": "KC"},
            "type": {"text": "Interception Return Touchdown"},
            "text": "P. Mahomes pass short left INTERCEPTED by M. Hyde for 42 yards, TOUCHDOWN.",
            "scoringPlay": True,
            "participants": [{"athlete": {"id": "qb1"}}, {"athlete": {"id": "s1"}}],
        },
        "nfl_m1",
        "KC",
        "BUF",
        ath_team,
        name_to_id,
    )
    assert [e.event_type for e in p6_evs] == ["interception_thrown", "pick_six_scored"]
    assert p6_evs[1].primary_player_id == "s1"

    # 3. Fumbles: lost w/ forced_fumble_recovered (forcer + recoverer) vs recovered by offense
    fum_lost_evs = espn_nfl_play_to_events(
        {
            "id": "nfl_fum_1",
            "period": {"number": 2},
            "clock": {"displayValue": "8:00"},
            "team": {"id": "KC"},
            "type": {"text": "Fumble Recovery (Opponent)"},
            "text": "I. Pacheco rushes left tackle for 4 yards, FUMBLES (G. Rousseau), RECOVERED by M. Milano at KC 40.",
            "statYardage": 4,
            "participants": [
                {"athlete": {"id": "rb1"}},
                {"athlete": {"id": "de1"}},
                {"athlete": {"id": "lb1"}},
            ],
        },
        "nfl_m1",
        "KC",
        "BUF",
        ath_team,
        name_to_id,
    )
    assert [e.event_type for e in fum_lost_evs] == ["rush_gain", "fumble_lost", "forced_fumble_recovered"]
    assert fum_lost_evs[1].primary_player_id == "rb1"
    assert fum_lost_evs[2].team_id == "BUF"
    assert fum_lost_evs[2].primary_player_id == "de1"
    assert fum_lost_evs[2].secondary_player_id == "lb1"

    fum_own_evs = espn_nfl_play_to_events(
        {
            "id": "nfl_fum_2",
            "period": {"number": 2},
            "clock": {"displayValue": "7:00"},
            "team": {"id": "KC"},
            "type": {"text": "Fumble Recovery (Own)"},
            "text": "I. Pacheco fumbles, recovered by I. Pacheco at KC 25.",
            "participants": [{"athlete": {"id": "rb1"}}],
        },
        "nfl_m1",
        "KC",
        "BUF",
        ath_team,
        name_to_id,
    )
    assert [e.event_type for e in fum_own_evs] == ["fumble_recovered_offense"]
    assert fum_own_evs[0].primary_player_id == "rb1"

    # 4. Field Goals: short (< 45) vs long (>= 45)
    fg_short = espn_nfl_play_to_events(
        {
            "id": "fg_s",
            "period": {"number": 1},
            "clock": {"displayValue": "2:00"},
            "team": {"id": "KC"},
            "type": {"text": "Field Goal Good"},
            "text": "H. Butker 44 yard field goal is GOOD.",
            "scoringPlay": True,
            "participants": [{"athlete": {"id": "k1"}}],
        },
        "nfl_m1",
        "KC",
        "BUF",
        ath_team,
        name_to_id,
    )
    fg_long = espn_nfl_play_to_events(
        {
            "id": "fg_l",
            "period": {"number": 4},
            "clock": {"displayValue": "0:12"},
            "team": {"id": "KC"},
            "type": {"text": "Field Goal Good"},
            "text": "H. Butker 45 yard field goal is GOOD.",
            "scoringPlay": True,
            "participants": [{"athlete": {"id": "k1"}}],
        },
        "nfl_m1",
        "KC",
        "BUF",
        ath_team,
        name_to_id,
    )
    assert [e.event_type for e in fg_short] == ["fg_made_short"]
    assert [e.event_type for e in fg_long] == ["fg_made_long"]

    # 5. DPI vs OPI
    dpi_evs = espn_nfl_play_to_events(
        {
            "id": "pen_dpi",
            "period": {"number": 4},
            "clock": {"displayValue": "1:30"},
            "team": {"id": "KC"},
            "type": {"text": "Penalty"},
            "text": "P. Mahomes pass incomplete deep to T. Hill. PENALTY on T. White, Defensive Pass Interference, 22 yards, enforced at BUF 40 - No Play.",
            "statYardage": 22,
            "participants": [
                {"athlete": {"id": "qb1"}},
                {"athlete": {"id": "wr1"}},
                {"athlete": {"id": "cb1"}},
            ],
        },
        "nfl_m1",
        "KC",
        "BUF",
        ath_team,
        name_to_id,
    )
    assert [e.event_type for e in dpi_evs] == ["penalty_major", "penalty_drawn_dpi"]
    assert dpi_evs[0].team_id == "BUF"
    assert dpi_evs[0].primary_player_id == "cb1"
    assert dpi_evs[1].team_id == "KC"
    assert dpi_evs[1].primary_player_id == "qb1"

    opi_evs = espn_nfl_play_to_events(
        {
            "id": "pen_opi",
            "period": {"number": 4},
            "clock": {"displayValue": "1:10"},
            "team": {"id": "KC"},
            "type": {"text": "Penalty"},
            "text": "PENALTY on T. Hill, Offensive Pass Interference, 10 yards, enforced at BUF 18 - No Play.",
            "statYardage": 10,
            "participants": [{"athlete": {"id": "wr1"}}],
        },
        "nfl_m1",
        "KC",
        "BUF",
        ath_team,
        name_to_id,
    )
    assert [e.event_type for e in opi_evs] == ["penalty_minor"]
    assert opi_evs[0].team_id == "KC"
    assert opi_evs[0].primary_player_id == "wr1"

    # 6. to_normalized_events dispatch with sport="nfl"
    canon_evs = to_normalized_events(
        {
            "sport": "nfl",
            "event_id": "canon_nfl_1",
            "clock_minute": 12.5,
            "event_type": "pass_td",
            "team_id": "KC",
            "primary_player_id": "qb1",
            "secondary_player_id": "wr1",
            "score_home": 7,
            "score_away": 0,
        },
        match_id="nfl_m1",
        home_team_id="KC",
        away_team_id="BUF",
    )
    assert len(canon_evs) == 1
    assert canon_evs[0].sport == "nfl"
    assert canon_evs[0].event_type == "pass_td"
    assert canon_evs[0].secondary_player_id == "wr1"

    espn_dispatched = to_normalized_events(
        {
            "sport": "nfl",
            "id": "espn_disp_1",
            "period": {"number": 5},
            "clock": {"displayValue": "5:00"},
            "team": {"id": "KC"},
            "type": {"text": "Field Goal Good"},
            "text": "H. Butker 52 yard field goal is GOOD.",
            "scoringPlay": True,
            "participants": [{"athlete": {"id": "k1"}}],
        },
        match_id="nfl_m1",
        home_team_id="KC",
        away_team_id="BUF",
        athlete_to_team=ath_team,
    )
    assert len(espn_dispatched) == 1
    assert espn_dispatched[0].event_type == "fg_made_long"
    assert espn_dispatched[0].clock_minute == 65.0


def test_nfl_hydrate_match_from_summary() -> None:
    """Verify hydrate_nfl_match_from_summary deduplicates players, syncs active mins, and replays drives."""
    summary = {
        "header": {
            "competitions": [
                {
                    "competitors": [
                        {"homeAway": "home", "team": {"id": "12", "abbreviation": "KC"}},
                        {"homeAway": "away", "team": {"id": "2", "abbreviation": "BUF"}},
                    ],
                    "status": {"period": 4, "displayClock": "0:00", "type": {"completed": True, "state": "post"}},
                }
            ]
        },
        "boxscore": {
            "players": [
                {
                    "team": {"id": "12", "abbreviation": "KC"},
                    "statistics": [
                        {
                            "name": "passing",
                            "athletes": [
                                {
                                    "athlete": {"id": "qb_kc", "displayName": "Patrick Mahomes", "position": {"abbreviation": "QB"}},
                                    "starter": True,
                                    "stats": ["25/32"],
                                }
                            ],
                        },
                        {
                            "name": "rushing",
                            "athletes": [
                                {
                                    "athlete": {"id": "qb_kc", "displayName": "Patrick Mahomes", "position": {"abbreviation": "QB"}},
                                    "starter": False,
                                    "stats": ["4"],
                                },
                                {
                                    "athlete": {"id": "dnp_kc", "displayName": "Backup QB", "position": {"abbreviation": "QB"}},
                                    "didNotPlay": True,
                                    "stats": [],
                                },
                            ],
                        },
                        {
                            "name": "receiving",
                            "athletes": [
                                {
                                    "athlete": {"id": "wr_kc", "displayName": "Rashee Rice", "position": {"abbreviation": "WR"}},
                                    "starter": True,
                                    "stats": ["8"],
                                }
                            ],
                        },
                        {
                            "name": "kicking",
                            "athletes": [
                                {
                                    "athlete": {"id": "k_kc", "displayName": "Harrison Butker", "position": {"abbreviation": "K"}},
                                    "starter": True,
                                    "stats": ["2/2"],
                                }
                            ],
                        },
                    ],
                },
                {
                    "team": {"id": "2", "abbreviation": "BUF"},
                    "statistics": [
                        {
                            "name": "defensive",
                            "athletes": [
                                {
                                    "athlete": {"id": "edge_buf", "displayName": "Greg Rousseau", "position": {"abbreviation": "DE"}},
                                    "starter": True,
                                    "stats": ["5"],
                                },
                                {
                                    "athlete": {"id": "cb_buf", "displayName": "Taron Johnson", "position": {"abbreviation": "CB"}},
                                    "starter": True,
                                    "stats": ["4"],
                                },
                            ],
                        }
                    ],
                },
            ]
        },
        "drives": {
            "previous": [
                {
                    "team": {"id": "12"},
                    "plays": [
                        {
                            "id": "drv_p1",
                            "period": {"number": 1},
                            "clock": {"displayValue": "10:00"},
                            "type": {"text": "Passing Touchdown"},
                            "text": "P. Mahomes pass deep middle to R. Rice for 28 yards, TOUCHDOWN.",
                            "scoringPlay": True,
                            "statYardage": 28,
                            "homeScore": 7,
                            "awayScore": 0,
                        },
                        {
                            "id": "drv_p2",
                            "period": {"number": 2},
                            "clock": {"displayValue": "08:00"},
                            "type": {"text": "Sack"},
                            "text": "P. Mahomes sacked at KC 22 for -8 yards (G. Rousseau).",
                            "homeScore": 7,
                            "awayScore": 7,
                        },
                        {
                            "id": "drv_p3",
                            "period": {"number": 4},
                            "clock": {"displayValue": "01:00"},
                            "type": {"text": "Field Goal Good"},
                            "text": "H. Butker 51 yard field goal is GOOD.",
                            "scoringPlay": True,
                            "homeScore": 17,
                            "awayScore": 14,
                        },
                    ],
                }
            ]
        },
    }

    snap = hydrate_nfl_match_from_summary("nfl_summary_1", summary)
    assert snap["sport"] == "nfl"
    assert snap["clock_minute"] == 60.0
    assert snap["players"]["qb_kc"]["minutes_played"] == 30.0
    assert snap["players"]["wr_kc"]["minutes_played"] == 30.0
    assert snap["players"]["edge_buf"]["minutes_played"] == 30.0
    assert snap["players"]["k_kc"]["rating"] > 6.0
    assert snap["players"]["wr_kc"]["rating"] > 6.0
    assert snap["players"]["edge_buf"]["rating"] > 6.0
    assert snap["players"]["dnp_kc"]["has_participated"] is False
    assert snap["players"]["dnp_kc"]["rating"] == 6.0


# ---------------------------------------------------------------------------
# 6. UFC / MMA Sanity-Check Vectors, Engine & Adapter End-to-End Verification
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "name,role,minutes_played,total_impact,expected_z,expected_r",
    [
        ("Lay-and-Pray Wrestler", "GRAPPLER", 15.0, 0.45, 0.22, 6.3),
        ("Damage Striker", "STRIKER", 15.0, 5.20, 2.43, 8.7),
        ("Round 1 Clean KO Winner", "STRIKER", 3.5, 4.95, 3.55, 9.3),
    ],
)
def test_ufc_sanity_check_verification_vectors(
    name: str,
    role: str,
    minutes_played: float,
    total_impact: float,
    expected_z: float,
    expected_r: float,
) -> None:
    """Verify all 3 UFC/MMA Section 3 Sanity-Check Vectors via math_core and MatchRatingEngine."""
    profile = load_profile("ufc")
    rspec = profile["roles"][role]
    z_val = compute_z_score(
        total_impact=total_impact,
        minutes_played=minutes_played,
        mu_role=float(rspec["mu"]),
        sigma_role=float(rspec["sigma"]),
        t_std=float(profile["t_std"]),
        m_0=float(profile["m_0"]),
    )
    rating = map_z_to_rating(z_val)
    assert abs(z_val - expected_z) <= 0.01, f"{name}: got Z={z_val}, expected {expected_z}"
    assert abs(rating - expected_r) <= 0.05, f"{name}: got R={rating}, expected {expected_r}"

    h_lu, a_lu = _make_ufc_lineups(red_role=role, blue_role="ALLROUND")
    eng = MatchRatingEngine("ufc_gv", "ufc", h_lu, a_lu)
    state = eng._players["fighter_red"]
    state.cum_impact = total_impact
    state.event_count = 1
    eng._current_clock_minute = minutes_played
    eng._recalculate_player(state, minutes_played)
    assert abs(state.z_score - expected_z) <= 0.01
    assert abs(state.rating - expected_r) <= 0.05


def test_ufc_five_round_championship_override_does_not_mutate_profile() -> None:
    """
    Verify 5-round championship override (t_reg=25.0) via MatchRatingEngine and
    hydrate_ufc_bout_from_data preserves t_std=15.0, m_0=5.0, and does not mutate ufc.json.
    """
    assert load_profile("ufc")["t_reg"] == 15.0
    assert normalize_ufc_role("Muay Thai") == "STRIKER"
    assert normalize_ufc_role("Sambo") == "GRAPPLER"
    assert normalize_ufc_role("MMA") == "ALLROUND"

    h_lu, a_lu = _make_ufc_lineups()
    eng_5r = MatchRatingEngine("ufc_5r", "ufc", h_lu, a_lu, t_reg=25.0)
    assert eng_5r._t_reg == 25.0
    assert eng_5r._t_std == 15.0
    assert eng_5r._m_0 == 5.0
    assert load_profile("ufc")["t_reg"] == 15.0

    # At minute 15.0 (end of R3), t_reg=25.0 has tau=0.40 (L < 2.0), whereas 3-round t_reg=15.0 is clamped at 2.0
    eng_3r = MatchRatingEngine("ufc_3r", "ufc", h_lu, a_lu)
    lev_5r_r3 = eng_5r._fast_leverage(0, 0, 15.0)
    lev_3r_r3 = eng_3r._fast_leverage(0, 0, 15.0)
    lev_5r_r5 = eng_5r._fast_leverage(0, 0, 20.0)
    assert lev_5r_r3 == pytest.approx(compute_leverage(0, 0, 15.0, eng_5r.profile), abs=1e-9)
    assert lev_5r_r3 < 2.0
    assert lev_3r_r3 == pytest.approx(2.0, abs=1e-9)
    assert lev_5r_r5 > lev_5r_r3

    # Hydrate 5-round bout via rounds=5 and via isTitleFight=True
    for flag_kw in ({"rounds": 5}, {"isTitleFight": True}):
        snap = hydrate_ufc_bout_from_data(
            "ufc_title",
            {
                **flag_kw,
                "round": 5,
                "time": "2:30",
                "method": "KO/TKO",
                "fighter1": {"id": "champ", "name": "Champ", "style": "Boxer", "winner": True, "stats": {"sigStrikes": 40}},
                "fighter2": {"id": "challenger", "name": "Challenger", "style": "Wrestler", "winner": False, "stats": {"takedownsLanded": 2}},
            },
        )
        assert snap["clock_minute"] == 22.5
        assert snap["players"]["champ"]["minutes_played"] == 22.5
        assert snap["players"]["champ"]["rating"] > snap["players"]["challenger"]["rating"]
        assert load_profile("ufc")["t_reg"] == 15.0


def test_ufc_symmetric_1v1_impact_no_cohesion_no_lambda_err_and_top_negative() -> None:
    """
    Verify UFC gamma_cohesion == 0.0, team_net_on == 0.0, calibrated negative secondary_delta_v
    without lambda_err amplification, and opponent absorbed damage in top_negative.
    """
    h_lu, a_lu = _make_ufc_lineups()
    engine = MatchRatingEngine("ufc_sym", "ufc", h_lu, a_lu)
    assert engine._gamma == 0.0

    lev_2 = compute_leverage(0, 0, 2.0, engine.profile)
    engine.process_event(
        NormalizedEvent(
            event_id="kd_1",
            match_id="ufc_sym",
            sport="ufc",
            clock_minute=2.0,
            event_type="knockdown_heavy",
            team_id="fighter_red",
            primary_player_id="fighter_red",
            secondary_player_id="fighter_blue",
            is_home_team=True,
        )
    )
    lev_3 = compute_leverage(0, 0, 3.0, engine.profile)
    engine.process_event(
        NormalizedEvent(
            event_id="stk_1",
            match_id="ufc_sym",
            sport="ufc",
            clock_minute=3.0,
            event_type="sig_strike_head_distance",
            team_id="fighter_red",
            primary_player_id="fighter_red",
            secondary_player_id="fighter_blue",
            is_home_team=True,
        )
    )

    red = engine._players["fighter_red"]
    blue = engine._players["fighter_blue"]
    assert red.team_net_on == 0.0
    assert blue.team_net_on == 0.0
    assert red.cum_impact == pytest.approx(lev_2 * 1.550 + lev_3 * 0.065, abs=1e-9)
    # Opponent receives exact secondary_delta_v * L WITHOUT lambda_err (1.35x)
    assert blue.cum_impact == pytest.approx(lev_2 * -1.350 + lev_3 * -0.045, abs=1e-9)

    snap = engine.get_snapshot()
    blue_neg = snap["players"]["fighter_blue"]["breakdown"]["negative"]
    assert len(blue_neg) == 2
    assert blue_neg[0]["minute"] == 2.0
    assert blue_neg[0]["impact"] == pytest.approx(round(lev_2 * -1.350, 4), abs=1e-4)
    assert blue_neg[1]["minute"] == 3.0
    assert blue_neg[1]["impact"] == pytest.approx(round(lev_3 * -0.045, 4), abs=1e-4)


def test_ufc_damage_striker_beats_lay_and_pray_wrestler() -> None:
    """
    Verify Unified Rules calibration: damage striker (head strikes + flash KD + TD defense)
    decisively beats lay-and-pray wrestler (guard TDs + passive control time).
    """
    h_lu, a_lu = _make_ufc_lineups(red_id="striker", blue_id="wrestler", red_role="STRIKER", blue_role="GRAPPLER")
    engine = MatchRatingEngine("ufc_unified", "ufc", h_lu, a_lu)

    seq = 0
    for m_idx in range(35):
        seq += 1
        t_min = round(0.3 + m_idx * 0.4, 4)
        engine.process_event(
            NormalizedEvent(
                event_id=f"s_hd_{seq}",
                match_id="ufc_unified",
                sport="ufc",
                clock_minute=t_min,
                event_type="sig_strike_head_distance",
                team_id="striker",
                primary_player_id="striker",
                secondary_player_id="wrestler",
                is_home_team=True,
            )
        )

    engine.process_event(
        NormalizedEvent(
            event_id="s_kd",
            match_id="ufc_unified",
            sport="ufc",
            clock_minute=6.5,
            event_type="knockdown_flash",
            team_id="striker",
            primary_player_id="striker",
            secondary_player_id="wrestler",
            is_home_team=True,
        )
    )

    for td_def_idx, t_min in enumerate((2.2, 5.2, 8.2, 11.2), start=1):
        engine.process_event(
            NormalizedEvent(
                event_id=f"s_tdd_{td_def_idx}",
                match_id="ufc_unified",
                sport="ufc",
                clock_minute=t_min,
                event_type="takedown_defended",
                team_id="striker",
                primary_player_id="striker",
                secondary_player_id="wrestler",
                is_home_team=True,
            )
        )

    for td_idx, t_min in enumerate((3.0, 7.0, 10.0, 13.0), start=1):
        engine.process_event(
            NormalizedEvent(
                event_id=f"w_td_{td_idx}",
                match_id="ufc_unified",
                sport="ufc",
                clock_minute=t_min,
                event_type="takedown_landed_guard",
                team_id="wrestler",
                primary_player_id="wrestler",
                secondary_player_id="striker",
                is_home_team=False,
            )
        )

    for ctrl_idx in range(12):
        engine.process_event(
            NormalizedEvent(
                event_id=f"w_ctrl_{ctrl_idx}",
                match_id="ufc_unified",
                sport="ufc",
                clock_minute=round(3.5 + ctrl_idx * 0.9, 4),
                event_type="control_time_30s_passive",
                team_id="wrestler",
                primary_player_id="wrestler",
                secondary_player_id="striker",
                is_home_team=False,
            )
        )

    final_snap = engine.finalize(end_minute=15.0)
    s_snap = final_snap["players"]["striker"]
    w_snap = final_snap["players"]["wrestler"]
    assert s_snap["rating"] > w_snap["rating"]
    assert s_snap["z_score"] > 0.0
    assert w_snap["z_score"] < 0.0


def test_ufc_replay_determinism_commission_overturn_hydration_and_dispatch() -> None:
    """
    Verify UFC out-of-order / commission overturn (delete) deterministic replay,
    granular vs camelCase ESPN bout hydration, and to_normalized_events ('ufc'/'mma').
    """
    h_lu, a_lu = _make_ufc_lineups()
    live_eng = MatchRatingEngine("ufc_ooo", "ufc", h_lu, a_lu)

    e1 = NormalizedEvent(
        event_id="u1",
        match_id="ufc_ooo",
        sport="ufc",
        clock_minute=1.0,
        event_type="sig_strike_head_distance",
        team_id="fighter_red",
        primary_player_id="fighter_red",
        secondary_player_id="fighter_blue",
        is_home_team=True,
    )
    e2_foul = NormalizedEvent(
        event_id="u2_foul",
        match_id="ufc_ooo",
        sport="ufc",
        clock_minute=4.0,
        event_type="point_deduction",
        team_id="fighter_red",
        primary_player_id="fighter_red",
        is_home_team=True,
    )
    e3_finish = NormalizedEvent(
        event_id="u3",
        match_id="ufc_ooo",
        sport="ufc",
        clock_minute=7.5,
        event_type="takedown_landed_dominant",
        team_id="fighter_blue",
        primary_player_id="fighter_blue",
        secondary_player_id="fighter_red",
        is_home_team=False,
    )
    e4_ooo = NormalizedEvent(
        event_id="u4_ooo",
        match_id="ufc_ooo",
        sport="ufc",
        clock_minute=2.5,
        event_type="knockdown_flash",
        team_id="fighter_red",
        primary_player_id="fighter_red",
        secondary_player_id="fighter_blue",
        is_home_team=True,
    )

    live_eng.process_event(e1)
    live_eng.process_event(e2_foul)
    live_eng.process_event(e3_finish)
    live_eng.process_event(e4_ooo)

    # Commission overturns foul point deduction
    live_eng.process_event(
        NormalizedEvent(
            event_id="u2_foul",
            match_id="ufc_ooo",
            sport="ufc",
            clock_minute=4.0,
            event_type="point_deduction",
            team_id="fighter_red",
            action="delete",
        )
    )

    fresh_eng = MatchRatingEngine("ufc_ooo", "ufc", h_lu, a_lu)
    for ev in (e1, e4_ooo, e3_finish):
        fresh_eng.process_event(ev)

    for pid in ("fighter_red", "fighter_blue"):
        lp = live_eng._players[pid]
        fp = fresh_eng._players[pid]
        assert lp.cum_impact == pytest.approx(fp.cum_impact, abs=1e-9)
        assert lp.minutes_played == pytest.approx(fp.minutes_played, abs=1e-9)
        assert lp.z_score == pytest.approx(fp.z_score, abs=1e-9)
        assert lp.rating == pytest.approx(fp.rating, abs=1e-9)
        assert lp.top_positive == fp.top_positive
        assert lp.top_negative == fp.top_negative

    # Hydrate UFC bout with granular events
    assert ufc_bout_clock_to_minute(2, "3:15") == 8.25
    granular_snap = hydrate_ufc_bout_from_data(
        "ufc_gran",
        {
            "fighter1": {"id": "red1", "name": "Red", "style": "Striker", "winner": True},
            "fighter2": {"id": "blue1", "name": "Blue", "style": "Grappler", "winner": False},
            "round": 1,
            "time": "3:30",
            "events": [
                {"id": "g1", "round": 1, "clock": "1:30", "type": "knockdown_heavy", "fighter_id": "red1"},
                {"id": "g2", "round": 1, "clock": "3:30", "type": "ko_tko_finish", "fighter_id": "red1"},
            ],
        },
    )
    assert granular_snap["clock_minute"] == 3.5
    assert granular_snap["players"]["red1"]["minutes_played"] == 3.5
    assert granular_snap["players"]["red1"]["rating"] > 8.5
    assert granular_snap["players"]["blue1"]["rating"] < 4.5

    # Hydrate UFC bout with camelCase ESPN bout summary
    espn_ufc_snap = hydrate_ufc_bout_from_data(
        "ufc_espn_sum",
        {
            "rounds": 3,
            "round": 2,
            "time": "3:15",
            "method": "KO/TKO",
            "fighter1": {
                "id": "f_win",
                "name": "Winner",
                "style": "Boxer",
                "winner": True,
                "stats": {
                    "sigStrikes": 28,
                    "takedownsLanded": 1,
                    "subAttempts": 0,
                    "controlSeconds": 35,
                },
            },
            "fighter2": {
                "id": "f_lose",
                "name": "Loser",
                "style": "BJJ",
                "winner": False,
                "stats": {
                    "sigStrikes": 12,
                    "takedownsLanded": 1,
                    "subAttempts": 1,
                    "controlSeconds": 65,
                },
            },
        },
    )
    assert espn_ufc_snap["clock_minute"] == 8.25
    assert espn_ufc_snap["players"]["f_win"]["minutes_played"] == 8.25
    assert espn_ufc_snap["players"]["f_lose"]["minutes_played"] == 8.25
    assert espn_ufc_snap["players"]["f_win"]["rating"] > espn_ufc_snap["players"]["f_lose"]["rating"]
    assert any(item["impact"] < 0 for item in espn_ufc_snap["players"]["f_lose"]["breakdown"]["negative"])

    # to_normalized_events with sport="ufc" and sport="mma"
    ufc_disp = to_normalized_events(
        {
            "sport": "ufc",
            "id": "disp_ufc_1",
            "round": 2,
            "time": "1:30",
            "type": "Heavy Knockdown",
            "fighter_id": "red1",
        },
        match_id="ufc_d",
        home_team_id="red1",
        away_team_id="blue1",
    )
    mma_disp = to_normalized_events(
        {
            "sport": "mma",
            "id": "disp_mma_1",
            "round": 3,
            "time": "4:00",
            "event_type": "submission_finish",
            "primary_player_id": "blue1",
        },
        match_id="ufc_d",
        home_team_id="red1",
        away_team_id="blue1",
    )
    assert len(ufc_disp) == 1
    assert ufc_disp[0].sport == "ufc"
    assert ufc_disp[0].clock_minute == 6.5
    assert ufc_disp[0].event_type == "knockdown_heavy"
    assert ufc_disp[0].secondary_player_id == "blue1"

    assert len(mma_disp) == 1
    assert mma_disp[0].sport == "ufc"
    assert mma_disp[0].clock_minute == 14.0
    assert mma_disp[0].event_type == "submission_finish"
    assert mma_disp[0].secondary_player_id == "red1"

