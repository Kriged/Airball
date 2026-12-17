from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

from .models import NormalizedEvent

_PROFILES_DIR = Path(__file__).resolve().parent / "profiles"
_SIGMOID_BETA = math.log(1.25)  # 0.22314355131420976 -> Z=0 maps to exactly 6.0
_SIGMOID_ALPHA = 0.65


def load_profile(sport: str) -> dict[str, Any]:
    """Load a sport calibration profile JSON from profiles/<sport>.json."""
    if not sport or "/" in sport or "\\" in sport or ".." in sport:
        raise ValueError(f"Invalid sport profile name: {sport!r}")
    profile_path = _PROFILES_DIR / f"{sport}.json"
    if not profile_path.is_file():
        raise FileNotFoundError(f"Sport profile not found: {profile_path}")
    return json.loads(profile_path.read_text(encoding="utf-8"))


def _lookup_xt(
    xt_grid: list[list[float]],
    x: float,
    y: float,
    n_rows: int,
    n_cols: int,
) -> float:
    """Lookup expected threat value V(x, y) from a [0, 100] x [0, 100] grid."""
    col = min(n_cols - 1, max(0, int((x / 100.0) * n_cols)))
    row = min(n_rows - 1, max(0, int((y / 100.0) * n_rows)))
    return float(xt_grid[row][col])


def compute_event_delta_v(
    event: NormalizedEvent,
    profile: dict[str, Any],
) -> tuple[float, float, bool, float]:
    """
    Resolve Layer 1 state-transition value for an event.

    Returns:
        (primary_delta_v, secondary_delta_v, is_unforced_error, cohesion_val)
    """
    events_table: dict[str, dict[str, Any]] = profile.get("events", {})
    event_spec = events_table.get(event.event_type, {})
    is_unforced_error = bool(event_spec.get("is_unforced_error", False))
    affects_cohesion = bool(event_spec.get("affects_cohesion", False))
    cohesion_val = float(event_spec.get("cohesion_val", 0.0)) if affects_cohesion else 0.0
    spec_secondary_dv = (
        float(event_spec.get("secondary_delta_v", 0.0))
        if event.secondary_player_id
        else 0.0
    )

    # Priority 1: Explicit feed quality metric (football xG or basketball shot_ep)
    if event.xg is not None:
        xg = max(0.0, min(1.0, float(event.xg)))
        if event.event_type in ("goal", "penalty_goal"):
            if event.secondary_player_id:
                theta = float(profile.get("assist_receiver_share", 0.30))
                primary_dv = (1.0 - xg) + theta * xg
                secondary_dv = (1.0 - theta) * xg
            else:
                primary_dv = max(0.55, 1.0 - 0.5 * xg)
                secondary_dv = 0.0
            return (primary_dv, secondary_dv, is_unforced_error, cohesion_val)

        if event.event_type in ("save_routine", "save_inside_box"):
            return (xg * 0.85, 0.0, is_unforced_error, cohesion_val)

        if event.event_type != "own_goal":
            primary_dv = -xg * 0.50
            secondary_dv = (
                xg * 0.85
                if (
                    event.secondary_player_id
                    and event.event_type
                    in ("shot_on_target_saved", "penalty_missed", "shot_saved")
                )
                else 0.0
            )
            return (primary_dv, secondary_dv, is_unforced_error, cohesion_val)

    if event.shot_ep is not None:
        shot_ep = float(event.shot_ep)
        if event.event_type == "fg2_made":
            return (2.0 - shot_ep, spec_secondary_dv, is_unforced_error, cohesion_val)
        if event.event_type == "fg3_made":
            return (3.0 - shot_ep, spec_secondary_dv, is_unforced_error, cohesion_val)
        if event.event_type == "ft_made":
            return (1.0 - shot_ep, 0.0, is_unforced_error, cohesion_val)
        if event.event_type in ("fg2_missed", "fg3_missed", "ft_missed"):
            return (-shot_ep, 0.0, is_unforced_error, cohesion_val)

    # Priority 2: Coordinate xT grid lookup on [0, 100] x [0, 100]
    xt_grid = profile.get("xt_grid")
    if (
        xt_grid
        and event.x_start is not None
        and event.y_start is not None
        and event.x_end is not None
        and event.y_end is not None
        and 0.0 <= event.x_start <= 100.0
        and 0.0 <= event.y_start <= 100.0
        and 0.0 <= event.x_end <= 100.0
        and 0.0 <= event.y_end <= 100.0
    ):
        n_rows = len(xt_grid)
        n_cols = len(xt_grid[0]) if n_rows > 0 else 0
        if n_rows > 0 and n_cols > 0:
            v_start = _lookup_xt(xt_grid, event.x_start, event.y_start, n_rows, n_cols)
            v_end = _lookup_xt(xt_grid, event.x_end, event.y_end, n_rows, n_cols)
            return (v_end - v_start, spec_secondary_dv, is_unforced_error, cohesion_val)

    # Priority 3: Static event-type table fallback
    if not event_spec:
        return (0.0, 0.0, False, 0.0)

    primary_dv = float(event_spec.get("delta_v", 0.0))
    return (primary_dv, spec_secondary_dv, is_unforced_error, cohesion_val)


def _logistic_wp(margin: float, tau: float, sigma_margin: float, epsilon: float) -> float:
    """Compute logistic win probability WP(m, tau)."""
    denom = sigma_margin * math.sqrt(tau + epsilon)
    if denom <= 0.0:
        return 0.5
    exponent = max(-500.0, min(500.0, -margin / denom))
    return 1.0 / (1.0 + math.exp(exponent))


def compute_leverage(
    score_team: int,
    score_opp: int,
    clock_minute: float,
    profile: dict[str, Any],
) -> float:
    """Compute symmetric game-state leverage L(t) per Section 2.2."""
    t_reg = float(profile["t_reg"])
    sigma_margin = float(profile["sigma_margin"])
    epsilon = float(profile["epsilon"])
    baseline_delta_wp = float(profile["baseline_delta_wp"])
    leverage_min = float(profile["leverage_min"])
    leverage_max = float(profile["leverage_max"])

    tau = max(0.0, 1.0 - (clock_minute / t_reg)) if t_reg > 0.0 else 0.0
    abs_margin = abs(score_team - score_opp)

    wp_plus = _logistic_wp(abs_margin + 1.0, tau, sigma_margin, epsilon)
    wp_minus = _logistic_wp(abs_margin - 1.0, tau, sigma_margin, epsilon)
    delta_wp = (wp_plus - wp_minus) / 2.0

    raw_leverage = delta_wp / baseline_delta_wp if baseline_delta_wp > 0.0 else 1.0
    return min(leverage_max, max(leverage_min, raw_leverage))


def compute_event_impact(
    delta_v: float,
    leverage: float,
    is_unforced_error: bool,
    lambda_err: float,
) -> float:
    """Apply asymmetric error penalty lambda_err to negative unforced errors (Section 2.3)."""
    if delta_v < 0.0 and is_unforced_error:
        return lambda_err * leverage * delta_v
    return leverage * delta_v


def compute_cohesion_bonus(
    team_net_on: float,
    gamma: float,
    sigma_role: float,
) -> float:
    """Compute bounded on-pitch cohesion bonus C_i(t) (Section 2.4)."""
    cap = 0.80 * sigma_role
    raw = gamma * team_net_on
    return min(cap, max(-cap, raw))


def compute_z_score(
    total_impact: float,
    minutes_played: float,
    mu_role: float,
    sigma_role: float,
    t_std: float,
    m_0: float,
) -> float:
    """Compute role-normalized Bayesian-shrunk Z-score Z_i(t) (Section 2.5)."""
    m_clamped = max(0.0, minutes_played)
    if sigma_role <= 0.0 or t_std <= 0.0:
        return 0.0
    denom = sigma_role * math.sqrt((m_clamped + m_0) / t_std)
    if denom <= 0.0:
        return 0.0
    expected = mu_role * (m_clamped / t_std)
    return (total_impact - expected) / denom


def map_z_to_rating(z_score: float) -> float:
    """Map Z_i(t) to [1.0, 10.0] anchored at Z=0 -> 6.0 (Section 2.6)."""
    exponent = max(-500.0, min(500.0, -(_SIGMOID_ALPHA * z_score + _SIGMOID_BETA)))
    raw_rating = 1.0 + 9.0 / (1.0 + math.exp(exponent))
    return round(raw_rating, 1)
