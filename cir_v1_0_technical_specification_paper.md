# Part I: Technical Specification Paper — Contextual Impact Rating (CIR v1.0)

## 1. System Overview & Architectural Constraints
**CIR (Contextual Impact Rating)** is a deterministic, real-time player rating engine that scores athletes on a **`[1.0, 10.0]`** scale from live play-by-play streams. It replaces box-score stat counting with state-value impact, game-state leverage, asymmetric error penalties, and Bayesian sample-size shrinkage.

* **Runtime Complexity:** $O(1)$ per incoming play-by-play event during normal live play; $O(N)$ deterministic full-match replay (under 5 ms for up to 2,000 events) whenever a feed issues an event edit, deletion, or VAR/stat reversal.
* **Zero External Dependencies:** The core Python package (`cir_engine`) must use only the Python Standard Library (`math`, `json`, `dataclasses`, `pathlib`, `typing`) to avoid version conflicts with existing backends.
* **Dual Feed Compatibility:** Supports both **coordinate-rich feeds** (`x, y` pitch/court coordinates) and **event-only feeds** (type + player + timestamp) automatically via graceful fallback.
* **Sport Agnostic Core:** All sport-specific constants, role baselines, and event values live in static JSON profile files (`profiles/football.json`, `profiles/basketball.json`). Adding new sports requires only a new JSON file.

---

## 2. Mathematical Engine Specification

### 2.1 Layer 1: State-Transition Value ($\Delta V$)
Every normalized event $e_t$ produces a base impact value $\Delta V(e_t)$ representing the shift in expected scoring outcome:

$$\Delta V(e_t) = V(S_t) - V(S_{t-1})$$

**Resolution Priority (check in order):**
1. **Explicit Feed Quality Metric (if provided):** If the feed supplies `xg` (football shot expected goals) or `shot_ep` (expected points of shot location):
   * **Goal scored (assisted):** Scorer receives finishing credit $(1.0 - \text{xG}) + \theta \cdot \text{xG}$ where $\theta = 0.30$; assister receives $(1.0 - \theta) \cdot \text{xG}$.
   * **Goal scored (unassisted):** Scorer receives $1.0 - 0.5 \cdot \text{xG}$ (capped at a minimum of $+0.55$).
   * **Missed/saved shot:** Shooter receives $-\text{xG} \cdot 0.50$ (penalizing wasted high-quality chances without over-punishing speculative attempts); goalkeeper receives $+\text{xG} \cdot 0.85$ on a save.
2. **Coordinate Grid Lookup (if `x, y` provided on $[0, 100] \times [0, 100]$):** Look up $V(S)$ from the sport profile's static Expected Threat ($xT$) / shot-value matrix and compute $\Delta V = V(x_{\text{end}}, y_{\text{end}}) - V(x_{\text{start}}, y_{\text{start}})$.
3. **Static Event-Type Table Fallback (default):** Look up `base_delta_v` directly from the sport JSON profile using `event_type`.

### 2.2 Layer 2: Game-State Leverage ($L_t$)
Compute the logistic win probability from score differential $m = \text{score}_{\text{team}} - \text{score}_{\text{opp}}$ and remaining regulation fraction $\tau = \max\!\left(0.0, 1.0 - \frac{t}{T_{\text{reg}}}\right)$:

$$WP(m, \tau) = \frac{1}{1 + \exp\!\left(-\frac{m}{\sigma \sqrt{\tau + \epsilon}}\right)}$$

Where $\epsilon = 0.02$, and $\sigma$ is the sport margin standard deviation (`1.35` for football, `12.5` for basketball). During overtime/extra time, $\tau$ remains clamped at `0.0` (maintaining maximum clutch sensitivity).

To keep leverage strictly symmetric for both the leading and trailing teams at any moment, compute the symmetric 1-unit score sensitivity:

$$\Delta WP(m, \tau) = \frac{WP(|m| + 1, \tau) - WP(|m| - 1, \tau)}{2}$$

Normalize against the sport's kickoff sensitivity $\overline{\Delta WP} = WP(1, 1.0) - 0.5$ (`0.1756` for football, `0.0198` for basketball) and clip:

$$L(t) = \min\!\left(2.00, \; \max\!\left(0.45, \; \frac{\Delta WP(m, \tau)}{\overline{\Delta WP}}\right)\right)$$

### 2.3 Layer 3: Asymmetric Error Penalty ($\lambda$)
Apply the error amplifier $\lambda_{\text{err}} = 1.35$ exclusively to events flagged `is_unforced_error = true` in the sport profile when $\Delta V \lt 0$:

$$I(e_t) = \begin{cases} \lambda_{\text{err}} \cdot L(t) \cdot \Delta V(e_t) & \text{if } \Delta V(e_t) \lt 0 \text{ and } \text{is\_unforced\_error}(e_t) \\ L(t) \cdot \Delta V(e_t) & \text{otherwise} \end{cases}$$

### 2.4 Layer 4: On-Pitch Cohesion Bonus ($C_i$)
For every event flagged `affects_cohesion = true` (shots/xG events in football; possession-ending scores/stops in basketball), compute the team net value $\delta_{\text{team}}$ and credit $+L(t)\cdot \delta_{\text{team}}$ to every player currently in `on_pitch[acting_team]` and $-L(t)\cdot \delta_{\text{team}}$ to every player in `on_pitch[opposing_team]`.

Player $i$'s total cumulative impact at time $t$ is:

$$C_i(t) = \text{clip}\!\left(\gamma \cdot \text{team\_net\_on}_i(t), \; -0.80 \cdot \sigma_{\text{role}}, \; +0.80 \cdot \sigma_{\text{role}}\right)$$

$$S_i(t) = \text{cum\_impact}_i(t) + C_i(t)$$

Where $\gamma = 0.12$ (football) or $\gamma = 0.10$ (basketball). The cap prevents an individual player's rating from being overwhelmed by a team blowout.

### 2.5 Layer 5: Role-Normalized Bayesian Shrinkage ($Z_i$)
Standardize $S_i(t)$ using the player's role baseline ($\mu_{\text{role}}, \sigma_{\text{role}}$), active minutes played $m_i(t)$, standard full-match duration $T_{\text{std}}$, and Bayesian pseudocount $M_0$:

$$Z_i(t) = \frac{S_i(t) - \mu_{\text{role}} \cdot \frac{m_i(t)}{T_{\text{std}}}}{\sigma_{\text{role}} \cdot \sqrt{\frac{m_i(t) + M_0}{T_{\text{std}}}}}$$

* **Football:** $T_{\text{std}} = 90.0$, $M_0 = 25.0$
* **Basketball:** $T_{\text{std}} = 36.0$, $M_0 = 12.0$

### 2.6 Layer 6: Non-Linear Mapping to `[1.0, 10.0]`
Map $Z_i(t)$ through the anchored logistic sigmoid ($\alpha = 0.65$, $\beta = \ln(1.25) = 0.22314355$ so $Z = 0 \implies R = 6.0$ exactly):

$$R_i(t) = \text{round}\!\left(1.0 + \frac{9.0}{1.0 + \exp\!\left(-(0.65 \cdot Z_i(t) + 0.22314355)\right)}, \; 1\right)$$

* **Provisional Flag:** Set `is_provisional = true` while $m_i(t) \lt M_{\text{prov}}$ (`15.0` min football, `6.0` min basketball).
* **Display Gate:** If a player has $m_i(t) == 0$ and `event_count == 0`, return `rating = 6.0` with `has_participated = false` so the frontend can display `—` for unused bench players.

---

## 3. Data Contracts & Schemas

### 3.1 Normalized Backend Input (`NormalizedEvent`)
Your existing play-by-play ingestion layer converts vendor-specific events into this contract before calling `engine.process_event(event)`:

```python
from dataclasses import dataclass, field
from typing import Optional, Literal

@dataclass(frozen=True)
class NormalizedEvent:
    event_id: str                 # Globally unique vendor event ID (for idempotency/edits)
    match_id: str
    sport: Literal["football", "basketball"]
    clock_minute: float           # Elapsed regulation+OT minutes (e.g., 67.5)
    event_type: str               # Must match key in profiles/<sport>.json or "sub_in"/"sub_out"/"clock_tick"
    team_id: str
    primary_player_id: Optional[str] = None
    secondary_player_id: Optional[str] = None  # e.g., assister, fouled player, player subbed out
    score_home: int = 0
    score_away: int = 0
    is_home_team: bool = True
    xg: Optional[float] = None                 # Optional football shot quality [0.0, 1.0]
    x_start: Optional[float] = None            # Optional normalized [0, 100]
    y_start: Optional[float] = None
    x_end: Optional[float] = None
    y_end: Optional[float] = None
    action: Literal["add", "update", "delete"] = "add"
    label: Optional[str] = None                # Human-readable feed text for UI breakdown tooltips
```

### 3.2 Per-Player Live State (`PlayerLiveState`)
Stored in memory (or Redis hash) per active `match_id`:

```python
@dataclass
class ImpactAttribution:
    event_id: str
    clock_minute: float
    event_type: str
    label: str
    impact: float                 # Signed weighted impact I(e_t)

@dataclass
class PlayerLiveState:
    player_id: str
    team_id: str
    role: str                     # e.g., "GK", "DEF", "MID", "FWD" or "G", "F", "C"
    is_on_pitch: bool = False
    last_sub_in_minute: Optional[float] = None
    minutes_played: float = 0.0
    cum_impact: float = 0.0
    team_net_on: float = 0.0
    event_count: int = 0
    z_score: float = 0.0
    rating: float = 6.0
    prev_rating: float = 6.0
    top_positive: list[ImpactAttribution] = field(default_factory=list)  # Max 3, sorted desc
    top_negative: list[ImpactAttribution] = field(default_factory=list)  # Max 3, sorted asc
```

### 3.3 Outbound WebSocket / REST Payload (`RatingDeltaPayload`)
Broadcast only modified players after each event (or full snapshot on initial client join):

```json
{
  "type": "RATING_UPDATE",
  "match_id": "match_98231",
  "clock_minute": 67.5,
  "leverage": 1.42,
  "players": {
    "player_104": {
      "rating": 8.9,
      "delta": 0.2,
      "z_score": 2.63,
      "minutes_played": 67.5,
      "is_provisional": false,
      "is_on_pitch": true,
      "breakdown": {
        "positive": [
          { "minute": 67.5, "label": "Interception halting counterattack", "impact": 0.28 },
          { "minute": 41.0, "label": "Line-breaking through ball", "impact": 0.24 }
        ],
        "negative": [
          { "minute": 23.0, "label": "Dispossessed in midfield", "impact": -0.05 }
        ]
      }
    }
  }
}
```

---

## 4. Sport Calibration Profiles (Drop-In JSON)

### 4.1 `cir_engine/profiles/football.json`
```json
{
  "sport": "football",
  "t_reg": 90.0,
  "t_std": 90.0,
  "m_0": 25.0,
  "m_prov": 15.0,
  "sigma_margin": 1.35,
  "epsilon": 0.02,
  "baseline_delta_wp": 0.1756,
  "leverage_min": 0.45,
  "leverage_max": 2.00,
  "lambda_err": 1.35,
  "gamma_cohesion": 0.12,
  "assist_receiver_share": 0.30,
  "roles": {
    "GK":  { "mu": 0.05, "sigma": 0.45 },
    "DEF": { "mu": 0.10, "sigma": 0.42 },
    "MID": { "mu": 0.15, "sigma": 0.45 },
    "FWD": { "mu": 0.20, "sigma": 0.55 },
    "DEFAULT": { "mu": 0.15, "sigma": 0.48 }
  },
  "events": {
    "goal":                    { "delta_v": 0.65, "secondary_delta_v": 0.28, "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": 0.65 },
    "penalty_goal":            { "delta_v": 0.24, "secondary_delta_v": 0.00, "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": 0.24 },
    "penalty_won":             { "delta_v": 0.72, "secondary_delta_v": 0.00, "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": 0.72 },
    "big_chance_created":      { "delta_v": 0.26, "secondary_delta_v": 0.00, "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": 0.26 },
    "key_pass":                { "delta_v": 0.11, "secondary_delta_v": 0.00, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "progressive_pass":        { "delta_v": 0.04, "secondary_delta_v": 0.00, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "shot_on_target_saved":    { "delta_v": 0.05, "secondary_delta_v": 0.22, "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": 0.12 },
    "big_chance_missed":       { "delta_v": -0.22,"secondary_delta_v": 0.00, "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": 0.22 },
    "penalty_missed":          { "delta_v": -0.76,"secondary_delta_v": 0.65, "is_unforced_error": true,  "affects_cohesion": true,  "cohesion_val": -0.76 },
    "save_routine":            { "delta_v": 0.14, "secondary_delta_v": 0.00, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "save_inside_box":         { "delta_v": 0.30, "secondary_delta_v": 0.00, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "interception":            { "delta_v": 0.09, "secondary_delta_v": 0.00, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "interception_high_value": { "delta_v": 0.16, "secondary_delta_v": 0.00, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "tackle_won":              { "delta_v": 0.07, "secondary_delta_v": 0.00, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "last_man_tackle":         { "delta_v": 0.35, "secondary_delta_v": 0.00, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "clearance_goal_line":     { "delta_v": 0.55, "secondary_delta_v": 0.00, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "ball_recovery":           { "delta_v": 0.025,"secondary_delta_v": 0.00, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "successful_dribble":      { "delta_v": 0.04, "secondary_delta_v": 0.00, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "turnover_midfield":       { "delta_v": -0.04,"secondary_delta_v": 0.00, "is_unforced_error": true,  "affects_cohesion": false, "cohesion_val": 0.00 },
    "error_leading_to_shot":   { "delta_v": -0.25,"secondary_delta_v": 0.00, "is_unforced_error": true,  "affects_cohesion": false, "cohesion_val": 0.00 },
    "error_leading_to_goal":   { "delta_v": -0.65,"secondary_delta_v": 0.00, "is_unforced_error": true,  "affects_cohesion": false, "cohesion_val": 0.00 },
    "penalty_conceded":        { "delta_v": -0.70,"secondary_delta_v": 0.00, "is_unforced_error": true,  "affects_cohesion": false, "cohesion_val": 0.00 },
    "own_goal":                { "delta_v": -0.75,"secondary_delta_v": 0.00, "is_unforced_error": true,  "affects_cohesion": true,  "cohesion_val": -0.75 },
    "yellow_card":             { "delta_v": -0.08,"secondary_delta_v": 0.00, "is_unforced_error": true,  "affects_cohesion": false, "cohesion_val": 0.00 },
    "red_card":                { "delta_v": -0.85,"secondary_delta_v": 0.00, "is_unforced_error": true,  "affects_cohesion": false, "cohesion_val": 0.00 }
  }
}
```

### 4.2 `cir_engine/profiles/basketball.json`
Basketball $\Delta V$ values are denominated in **points above/below replacement-level possession efficiency (~0.80 PPP + OREB recovery)** (CIR v1.1):

```json
{
  "sport": "basketball",
  "t_reg": 48.0,
  "t_std": 36.0,
  "m_0": 12.0,
  "m_prov": 6.0,
  "sigma_margin": 12.5,
  "epsilon": 0.02,
  "baseline_delta_wp": 0.0198,
  "leverage_min": 0.70,
  "leverage_max": 1.50,
  "lambda_err": 1.15,
  "gamma_cohesion": 0.10,
  "assist_receiver_share": 0.55,
  "roles": {
    "G":       { "mu": 4.0, "sigma": 6.0 },
    "F":       { "mu": 4.0, "sigma": 6.0 },
    "C":       { "mu": 4.0, "sigma": 5.8 },
    "DEFAULT": { "mu": 4.0, "sigma": 6.0 }
  },
  "events": {
    "fg2_made":           { "delta_v": 1.30,  "secondary_delta_v": 0.70, "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": 0.90 },
    "fg2_missed":         { "delta_v": -0.70, "secondary_delta_v": 0.00, "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": -1.10 },
    "fg3_made":           { "delta_v": 2.30,  "secondary_delta_v": 0.85, "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": 1.90 },
    "fg3_missed":         { "delta_v": -0.70, "secondary_delta_v": 0.00, "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": -1.10 },
    "ft_made":            { "delta_v": 0.62,  "secondary_delta_v": 0.00, "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": 0.52 },
    "ft_missed":          { "delta_v": -0.42, "secondary_delta_v": 0.00, "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": -0.48 },
    "offensive_rebound":  { "delta_v": 0.90,  "secondary_delta_v": 0.00, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "defensive_rebound":  { "delta_v": 0.35,  "secondary_delta_v": 0.00, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "steal":              { "delta_v": 1.45,  "secondary_delta_v": 0.00, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "block":              { "delta_v": 1.05,  "secondary_delta_v": 0.00, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "charge_drawn":       { "delta_v": 1.20,  "secondary_delta_v": 0.00, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "turnover_live_ball": { "delta_v": -1.00, "secondary_delta_v": 0.00, "is_unforced_error": true,  "affects_cohesion": true,  "cohesion_val": -1.25 },
    "turnover_dead_ball": { "delta_v": -0.80, "secondary_delta_v": 0.00, "is_unforced_error": true,  "affects_cohesion": true,  "cohesion_val": -1.00 },
    "foul_shooting":      { "delta_v": -0.35, "secondary_delta_v": 0.00, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "foul_personal":      { "delta_v": -0.20, "secondary_delta_v": 0.00, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "foul_flagrant_tech": { "delta_v": -1.35, "secondary_delta_v": 0.00, "is_unforced_error": true,  "affects_cohesion": false, "cohesion_val": 0.00 }
  }
}
```

---

## 5. Real-Time Consistency & Edge-Case Rules

1. **Idempotency & Event Reversals (Append-Log + Fast Replay):**
   * Store an ordered dictionary `event_log: dict[str, NormalizedEvent]` per active match.
   * **`action == "add"` and `event_id` already exists:** Ignore (duplicate webhook/poll protection).
   * **`action == "add"` and `clock_minute` is monotonic:** Execute $O(1)$ incremental update.
   * **`action in ("update", "delete")` or out-of-order timestamp (e.g., VAR cancels a goal, NBA removes an assist):** Update/remove the entry in `event_log`, reset `PlayerLiveState` to kickoff lineups, and replay `event_log` in `(clock_minute, insertion_order)` order. Replaying 1,500 events takes under 3 ms in pure Python and guarantees zero floating-point drift.
2. **Active Minutes Tracking:**
   * Initialize starters with `is_on_pitch = True`, `last_sub_in_minute = 0.0`.
   * On `sub_out` or `red_card`: add `clock_minute - last_sub_in_minute` to `minutes_played`, set `is_on_pitch = False`.
   * On `sub_in`: set `is_on_pitch = True`, `last_sub_in_minute = clock_minute`.
   * On any event or periodic `clock_tick` (every 60s): for live rating calculation, compute effective minutes as `minutes_played + (clock_minute - last_sub_in_minute)` for players where `is_on_pitch == True`, without mutating base `minutes_played` until sub-out or full-time.
3. **Explainability Attribution (`top_positive` / `top_negative`):**
   * Whenever a player receives an event impact $I(e_t)$, insert an `ImpactAttribution` into `top_positive` (if $I \gt 0$, keep top 3 by `impact` descending) or `top_negative` (if $I \lt 0$, keep top 3 by `impact` ascending).

---

## 6. Golden Verification Test Vectors
The coding agent must implement automated tests asserting these exact mathematical outputs within $\pm 0.05$ rating points:

| Test Case | Sport | Role | `minutes_played` | Total Impact $S_i$ | Expected $Z_i$ | Expected Rating $R_i$ |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Neutral Kickoff | Football | `MID` | `0.0` | `0.00` | `0.00` | **`6.0`** |
| 4-Goal Striker w/ Blunders | Football | `FWD` | `90.0` | `+0.95` | `+1.21` | **`7.6`** |
| 0-Goal Controlling Midfielder | Football | `MID` | `90.0` | `+1.49` | `+2.63` | **`8.9`** |
| Strong 42-Pt Scorer | Basketball | `G` | `38.0` | `+22.62` | `+2.60` | **`8.8`** |
| Rough 42-Pt Scorer | Basketball | `G` | `38.0` | `+11.74` | `+1.06` | **`7.4`** |
| 14-Pt Two-Way Playmaker | Basketball | `G` | `36.0` | `+21.70` | `+2.56` | **`8.8`** |
| 8-Pt Defensive/Playmaking Anchor | Basketball | `F` | `34.0` | `+13.93` | `+1.50` | **`7.9`** |
| 24-Pt Brick-Heavy Chucker | Basketball | `G` | `36.0` | `-2.01` | `-0.87` | **`4.7`** |
| 4-Min Sub w/ 1 Interception | Football | `MID` | `4.0` | `+0.16` | `+0.60` | **`6.9`** |