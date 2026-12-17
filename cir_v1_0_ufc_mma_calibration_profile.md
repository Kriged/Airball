# CIR v1.0 Sport Calibration Profile: UFC / MMA

## 1. Anti-Box-Score Design Notes (Unified Rules Aligned)
* **Damage > Empty Control:** Under the Unified Rules of MMA, effective striking and grappling (immediate impact/finish threat) outweigh passive cage or top control. A fighter who lands **50 pitter-patter clinch knees** or holds **4 minutes of passive top control** without advancing position will **lose** in CIR to a fighter who lands heavy head strikes, rocks them, or threatens a deep submission.
* **Symmetric 1v1 Impact:** Because MMA is strictly 1v1, `gamma_cohesion = 0.0` and `assist_receiver_share = 0.0`. Every damaging or positional event credits `primary_player_id` (acting fighter) and applies a calibrated negative `secondary_delta_v` to `secondary_player_id` (opponent), keeping live fight ratings responsive without emitting duplicate events.
* **3-Round vs. 5-Round Bouts:** Default `t_reg = 15.0` (standard 3-round bout). For 5-round main events or title fights, override `t_reg = 25.0` at `MatchRatingEngine` initialization while keeping `t_std = 15.0` and `m_0 = 5.0` unchanged so championship rounds naturally carry higher leverage.
* **Knockdown & Finish Tiers:** Separates **flash knockdowns** (balance/brief drop) from **heavy knockdowns** (near-finish damage), and **shallow submission attempts** from **locked-in/deep submission threats** so the rating reflects how close the fight actually came to ending.

---

## 2. Drop-In JSON (`cir_engine/profiles/ufc.json`)

```json
{
  "sport": "ufc",
  "t_reg": 15.0,
  "t_std": 15.0,
  "m_0": 5.0,
  "m_prov": 3.0,
  "sigma_margin": 2.6,
  "epsilon": 0.02,
  "baseline_delta_wp": 0.0942,
  "leverage_min": 0.45,
  "leverage_max": 2.00,
  "lambda_err": 1.35,
  "gamma_cohesion": 0.00,
  "assist_receiver_share": 0.00,
  "roles": {
    "STRIKER":  { "mu": 0.00, "sigma": 1.85 },
    "GRAPPLER": { "mu": 0.00, "sigma": 1.80 },
    "ALLROUND": { "mu": 0.00, "sigma": 1.85 },
    "DEFAULT":  { "mu": 0.00, "sigma": 1.85 }
  },
  "events": {
    "sig_strike_head_distance":    { "delta_v": 0.065, "secondary_delta_v": -0.045, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "sig_strike_body_distance":    { "delta_v": 0.050, "secondary_delta_v": -0.035, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "sig_strike_leg_distance":     { "delta_v": 0.035, "secondary_delta_v": -0.020, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "sig_strike_clinch":           { "delta_v": 0.040, "secondary_delta_v": -0.025, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "sig_strike_ground_heavy":     { "delta_v": 0.085, "secondary_delta_v": -0.060, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "sig_strike_missed":           { "delta_v": -0.006,"secondary_delta_v": 0.000,  "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "strike_defended_slip":        { "delta_v": 0.015, "secondary_delta_v": 0.000,  "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },

    "fighter_rocked_wobbled":      { "delta_v": 0.650, "secondary_delta_v": -0.550, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "knockdown_flash":             { "delta_v": 0.950, "secondary_delta_v": -0.800, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "knockdown_heavy":             { "delta_v": 1.550, "secondary_delta_v": -1.350, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "cut_or_swelling_inflicted":   { "delta_v": 0.250, "secondary_delta_v": -0.200, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },

    "takedown_landed_guard":       { "delta_v": 0.300, "secondary_delta_v": -0.220, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "takedown_landed_dominant":    { "delta_v": 0.550, "secondary_delta_v": -0.420, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "takedown_defended":           { "delta_v": 0.200, "secondary_delta_v": -0.100, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "position_advance_mount_back": { "delta_v": 0.450, "secondary_delta_v": -0.350, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "guard_pass":                  { "delta_v": 0.220, "secondary_delta_v": -0.150, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "reversal_sweep":              { "delta_v": 0.380, "secondary_delta_v": -0.280, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "control_time_30s_active":     { "delta_v": 0.120, "secondary_delta_v": -0.080, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "control_time_30s_passive":    { "delta_v": 0.030, "secondary_delta_v": -0.015, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },

    "sub_attempt_shallow":         { "delta_v": 0.250, "secondary_delta_v": -0.120, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "sub_attempt_deep_locked":     { "delta_v": 0.850, "secondary_delta_v": -0.550, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "sub_escape":                  { "delta_v": 0.350, "secondary_delta_v": 0.000,  "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },

    "ko_tko_finish":               { "delta_v": 3.400, "secondary_delta_v": -2.900, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "submission_finish":           { "delta_v": 3.200, "secondary_delta_v": -2.700, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },
    "doctor_stoppage_win":         { "delta_v": 2.400, "secondary_delta_v": -2.000, "is_unforced_error": false, "affects_cohesion": false, "cohesion_val": 0.00 },

    "foul_warning":                { "delta_v": -0.180,"secondary_delta_v": 0.000,  "is_unforced_error": true,  "affects_cohesion": false, "cohesion_val": 0.00 },
    "point_deduction":             { "delta_v": -1.250,"secondary_delta_v": 0.000,  "is_unforced_error": true,  "affects_cohesion": false, "cohesion_val": 0.00 },
    "dq_loss":                     { "delta_v": -3.500,"secondary_delta_v": 0.000,  "is_unforced_error": true,  "affects_cohesion": false, "cohesion_val": 0.00 }
  }
}
```

---

## 3. Sanity-Check Verification Vectors (UFC / MMA)

| Scenario | Role | Fight Mins | Total Impact ($S_i$) | Expected $Z_i$ | Expected Rating ($R_i$) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Lay-and-Pray Wrestler** (4 takedowns, 6m passive control, absorbed 1 heavy knockdown) | `GRAPPLER` | `15.0` | `+0.45` | `+0.22` | **`6.3`** |
| **Damage Striker** (2 knockdowns, 45 clean head strikes, stuffed 5 takedowns) | `STRIKER` | `15.0` | `+5.20` | `+2.43` | **`8.7`** |
| **Round 1 Clean KO Winner** (3.5 mins elapsed, 1 heavy KD + KO finish) | `STRIKER` | `3.5` | `+4.95` | `+3.55` | **`9.3`** |