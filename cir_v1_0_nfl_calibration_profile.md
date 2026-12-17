# CIR v1.0 Sport Calibration Profile: American Football (NFL)

## 1. Anti-Box-Score Design Notes
* **EPA-Denominated Values:** Every `delta_v` is scaled directly to real-world **Expected Points Added (EPA)** so a 4th-down stop or a red-zone interception carries true match-winning weight, while empty garbage-time checkdowns in a 24-point blowout get crushed by Layer 2 leverage ($0.45\times$).
* **Trenches & Coverage Get Real Credit:** Offensive linemen, edge rushers, and shutdown corners rarely fill traditional box scores. This profile explicitly separates **QB pressures/hits**, **coverage lockups/pass breakups**, **run stops**, and **penalties/sacks allowed** so non-skill positions can legitimately earn `8.5+` ratings.
* **Active Time Calibration:** Because offensive and defensive units each play roughly half of a 60-minute game, `t_std` is set to `30.0` (standard active-unit minutes) with `m_0 = 10.0` so rotational pass-rushers and slot corners don't spike on 3 snaps, while full-time starters stabilize cleanly by halftime.
* **Primary vs. Secondary Player Mapping:**
  * **Passing plays:** `primary_player_id` = Quarterback, `secondary_player_id` = Targeted Receiver.
  * **Forced fumbles / Assisted sacks:** `primary_player_id` = Primary Defender, `secondary_player_id` = Recovering/Assisting Defender.
  * **Sacks / Pressures allowed:** Emit a separate negative event for the responsible OL when your feed identifies the blocker beaten.

---

## 2. Drop-In JSON (`cir_engine/profiles/nfl.json`)

```json
{
  "sport": "nfl",
  "t_reg": 60.0,
  "t_std": 30.0,
  "m_0": 10.0,
  "m_prov": 6.0,
  "sigma_margin": 13.5,
  "epsilon": 0.02,
  "baseline_delta_wp": 0.0183,
  "leverage_min": 0.45,
  "leverage_max": 2.00,
  "lambda_err": 1.35,
  "gamma_cohesion": 0.08,
  "assist_receiver_share": 0.45,
  "roles": {
    "QB":      { "mu": 0.40, "sigma": 6.80 },
    "RB":      { "mu": 0.05, "sigma": 3.40 },
    "WR":      { "mu": 0.10, "sigma": 3.60 },
    "TE":      { "mu": 0.05, "sigma": 3.10 },
    "OL":      { "mu": 0.00, "sigma": 2.20 },
    "IDL":     { "mu": 0.10, "sigma": 2.90 },
    "EDGE":    { "mu": 0.15, "sigma": 3.30 },
    "LB":      { "mu": 0.10, "sigma": 3.20 },
    "CB":      { "mu": 0.05, "sigma": 3.50 },
    "S":       { "mu": 0.05, "sigma": 3.30 },
    "K":       { "mu": 0.10, "sigma": 2.50 },
    "P":       { "mu": 0.05, "sigma": 2.10 },
    "DEFAULT": { "mu": 0.05, "sigma": 3.40 }
  },
  "events": {
    "pass_completion_short":       { "delta_v": 0.35,  "secondary_delta_v": 0.30,  "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": 0.35 },
    "pass_completion_first_down":  { "delta_v": 0.95,  "secondary_delta_v": 0.80,  "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": 0.95 },
    "pass_completion_explosive":   { "delta_v": 1.75,  "secondary_delta_v": 1.50,  "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": 1.75 },
    "pass_td":                     { "delta_v": 2.60,  "secondary_delta_v": 2.10,  "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": 2.60 },
    "pass_incompletion":           { "delta_v": -0.45, "secondary_delta_v": 0.00,  "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": -0.45 },
    "pass_incompletion_3rd_down":  { "delta_v": -1.10, "secondary_delta_v": 0.00,  "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": -1.10 },
    "pass_dropped":                { "delta_v": -1.55, "secondary_delta_v": 0.00,  "is_unforced_error": true,  "affects_cohesion": true,  "cohesion_val": -1.55 },
    "qb_scramble_first_down":      { "delta_v": 1.15,  "secondary_delta_v": 0.00,  "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": 1.15 },
    "turnover_worthy_play":        { "delta_v": -1.60, "secondary_delta_v": 0.00,  "is_unforced_error": true,  "affects_cohesion": false, "cohesion_val": 0.00 },
    "interception_thrown":         { "delta_v": -4.10, "secondary_delta_v": 0.00,  "is_unforced_error": true,  "affects_cohesion": true,  "cohesion_val": -4.10 },
    "sack_taken":                  { "delta_v": -1.65, "secondary_delta_v": 0.00,  "is_unforced_error": true,  "affects_cohesion": true,  "cohesion_val": -1.65 },
    "intentional_grounding":       { "delta_v": -1.50, "secondary_delta_v": 0.00,  "is_unforced_error": true,  "affects_cohesion": true,  "cohesion_val": -1.50 },

    "rush_gain":                   { "delta_v": 0.35,  "secondary_delta_v": 0.00,  "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": 0.35 },
    "rush_first_down":             { "delta_v": 0.90,  "secondary_delta_v": 0.00,  "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": 0.90 },
    "rush_explosive":              { "delta_v": 1.65,  "secondary_delta_v": 0.00,  "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": 1.65 },
    "rush_td":                     { "delta_v": 2.25,  "secondary_delta_v": 0.00,  "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": 2.25 },
    "rush_stuffed":                { "delta_v": -0.65, "secondary_delta_v": 0.00,  "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": -0.65 },
    "broken_tackle":               { "delta_v": 0.35,  "secondary_delta_v": 0.00,  "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "fumble_lost":                 { "delta_v": -3.80, "secondary_delta_v": 0.00,  "is_unforced_error": true,  "affects_cohesion": true,  "cohesion_val": -3.80 },
    "fumble_recovered_offense":    { "delta_v": -0.85, "secondary_delta_v": 0.00,  "is_unforced_error": true,  "affects_cohesion": false, "cohesion_val": 0.00 },
    "two_pt_conversion_good":      { "delta_v": 1.05,  "secondary_delta_v": 0.85,  "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": 1.05 },

    "ol_pancake_key_block":        { "delta_v": 0.45,  "secondary_delta_v": 0.00,  "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "ol_pressure_allowed":         { "delta_v": -0.45, "secondary_delta_v": 0.00,  "is_unforced_error": true,  "affects_cohesion": false, "cohesion_val": 0.00 },
    "ol_sack_allowed":             { "delta_v": -1.45, "secondary_delta_v": 0.00,  "is_unforced_error": true,  "affects_cohesion": false, "cohesion_val": 0.00 },

    "interception_caught":         { "delta_v": 4.10,  "secondary_delta_v": 0.00,  "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": 4.10 },
    "pick_six_scored":             { "delta_v": 5.80,  "secondary_delta_v": 0.00,  "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": 5.80 },
    "forced_fumble_recovered":     { "delta_v": 3.80,  "secondary_delta_v": 1.60,  "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": 3.80 },
    "sack_made":                   { "delta_v": 1.85,  "secondary_delta_v": 0.90,  "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": 1.85 },
    "qb_hit_pressure":             { "delta_v": 0.55,  "secondary_delta_v": 0.00,  "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "tackle_for_loss":             { "delta_v": 1.10,  "secondary_delta_v": 0.00,  "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "fourth_down_stop":            { "delta_v": 2.40,  "secondary_delta_v": 0.00,  "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": 2.40 },
    "tackle_solo_stop":            { "delta_v": 0.35,  "secondary_delta_v": 0.00,  "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "missed_tackle":               { "delta_v": -0.65, "secondary_delta_v": 0.00,  "is_unforced_error": true,  "affects_cohesion": false, "cohesion_val": 0.00 },
    "pass_defended":               { "delta_v": 1.05,  "secondary_delta_v": 0.00,  "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "coverage_td_allowed":         { "delta_v": -2.10, "secondary_delta_v": 0.00,  "is_unforced_error": true,  "affects_cohesion": false, "cohesion_val": 0.00 },
    "safety_scored_def":           { "delta_v": 3.40,  "secondary_delta_v": 0.00,  "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": 3.40 },

    "fg_made_short":               { "delta_v": 0.35,  "secondary_delta_v": 0.00,  "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": 0.35 },
    "fg_made_long":                { "delta_v": 1.45,  "secondary_delta_v": 0.00,  "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": 1.45 },
    "fg_missed":                   { "delta_v": -2.10, "secondary_delta_v": 0.00,  "is_unforced_error": true,  "affects_cohesion": true,  "cohesion_val": -2.10 },
    "xp_made":                     { "delta_v": 0.08,  "secondary_delta_v": 0.00,  "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": 0.08 },
    "xp_missed":                   { "delta_v": -0.95, "secondary_delta_v": 0.00,  "is_unforced_error": true,  "affects_cohesion": true,  "cohesion_val": -0.95 },
    "kick_blocked":                { "delta_v": 2.90,  "secondary_delta_v": 0.00,  "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": 2.90 },
    "punt_inside_20":              { "delta_v": 0.60,  "secondary_delta_v": 0.00,  "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "return_td":                   { "delta_v": 4.80,  "secondary_delta_v": 0.00,  "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": 4.80 },

    "penalty_minor":               { "delta_v": -0.60, "secondary_delta_v": 0.00,  "is_unforced_error": true,  "affects_cohesion": false, "cohesion_val": 0.00 },
    "penalty_major":               { "delta_v": -1.65, "secondary_delta_v": 0.00,  "is_unforced_error": true,  "affects_cohesion": false, "cohesion_val": 0.00 },
    "penalty_drawn_dpi":           { "delta_v": 1.85,  "secondary_delta_v": 0.00,  "is_unforced_error": false, "affects_cohesion": true,  "cohesion_val": 1.85 }
  }
}
```

---

## 3. Sanity-Check Verification Vectors (NFL)

| Scenario | Role | Active Mins | Total Impact ($S_i$) | Expected $Z_i$ | Expected Rating ($R_i$) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **3-TD QB w/ 2 Costly Picks** | `QB` | `30.0` | `+1.80` | `+0.18` | **`6.2`** |
| **0-TD Shutdown Edge Rusher** (2 sacks, 5 pressures, 1 TFL) | `EDGE` | `30.0` | `+7.55` | `+1.94` | **`8.3`** |
| **Elite Clutch QB** (280 yds, 3 TD, 0 INT, 4th-qtr drive) | `QB` | `30.0` | `+16.20` | `+2.01` | **`8.4`** |