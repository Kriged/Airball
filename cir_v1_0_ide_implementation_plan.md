# Part II: Step-by-Step IDE Implementation Plan

## Target Module Layout
Drop the engine in as an isolated sidecar module so your existing routes, models, and database migrations remain untouched:

```text
backend/
└── cir_engine/
    ├── __init__.py
    ├── models.py          # NormalizedEvent, PlayerLiveState, ImpactAttribution
    ├── math_core.py       # Pure functions: leverage(), z_score(), rating_from_z()
    ├── engine.py          # MatchRatingEngine (event_log, replay, O(1) incremental updates)
    ├── registry.py        # In-memory/Redis manager keyed by match_id
    ├── adapter.py         # Maps YOUR existing play-by-play payload -> NormalizedEvent
    ├── profiles/
    │   ├── football.json
    │   └── basketball.json
    └── tests/
        └── test_cir_golden.py

frontend/src/
└── features/ratings/
    ├── ratingUtils.js     # Color tiers, delta formatting, provisional handling
    ├── useLiveRatings.js  # Merges RATING_UPDATE WebSocket deltas into client state
    ├── RatingBadge.jsx    # Color-coded pill + animated up/down tick indicator
    └── RatingTooltip.jsx  # "Why is he an 8.9?" top positive/negative event breakdown
```

## Phase 1: Pure Python Rating Engine (Zero Integration Risk)
1. **Create `profiles/*.json`** verbatim from Section 4 of `CIR_SPEC.md`.
2. **Implement `math_core.py`** with pure, side-effect-free functions for `compute_leverage()`, `compute_event_impact()`, `compute_z_score()`, and `map_z_to_rating()`.
3. **Implement `engine.py` (`MatchRatingEngine`)**:
   * Constructor accepts `(match_id, sport, home_lineup, away_lineup, profile_dict)`.
   * Method `process_event(event: NormalizedEvent) -> dict` returns the serialized `RatingDeltaPayload` containing only affected players.
   * Method `get_snapshot() -> dict` returns all players' current ratings (for clients joining mid-match).
   * Implement the `event_log` replay path for `update`/`delete`/out-of-order events.
4. **Run `pytest cir_engine/tests/test_cir_golden.py`** to verify all 6 Golden Test Vectors, plus VAR reversal replay, duplicate `event_id` idempotency, and substitution minute-tracking tests.

## Phase 2: Non-Invasive Python Backend Wiring
1. **Build `adapter.py`**: Inspect your existing play-by-play feed parser and write `to_normalized_events(raw_feed_event) -> list[NormalizedEvent]`. Note that a single raw feed string (e.g., *"Goal by Player A, assisted by Player B"* or *"Substitution: Player C replaces Player D"*) may map to 1 or 2 `NormalizedEvent` objects.
2. **Hook into the live ingestion pipeline (2–5 lines of code):**
   * On match start/lineup load: call `cir_registry.init_match(match_id, sport, starters)`.
   * Right after your backend parses a live play-by-play event: call `delta = cir_registry.ingest(raw_event)` and push `delta` over your existing WebSocket/SSE channel (or attach `ratings` to your existing match-state JSON response).
   * On full-time: persist the final `get_snapshot()` JSON blob into your existing match archive table and evict the match from memory to prevent leaks.
3. **Add one REST fallback endpoint:** `GET /api/matches/{match_id}/ratings` returning `get_snapshot()` so users refreshing the page mid-match immediately hydrate full ratings before the next WebSocket tick arrives.

## Phase 3: JavaScript Frontend Integration
1. **State Merge (`useLiveRatings.js`):**
   * Fetch initial snapshot from `GET /api/matches/{match_id}/ratings` on mount.
   * Listen for `RATING_UPDATE` WebSocket messages and shallow-merge `payload.players` by `player_id` into state (`prev => ({ ...prev, ...payload.players })`).
   * Track `lastDelta` per player for 3 seconds to trigger a subtle green/red highlight pulse when a rating ticks up or down.
2. **Color-Tier Mapping (`ratingUtils.js`):**
   * **`8.5 – 10.0`**: Cyan/Blue (Elite / MOTM tier)
   * **`7.0 – 8.4`**: Green (Strong impact)
   * **`6.0 – 6.9`**: Amber/Yellow-Green (Solid / Baseline)
   * **`5.0 – 5.9`**: Orange (Below average)
   * **`1.0 – 4.9`**: Red (Liability / major errors)
   * **`has_participated === false`**: Muted gray `—`
   * **`is_provisional === true`**: Render rating with muted opacity or subtle dotted border so users know the sample is small.
3. **Explainability UI (`RatingBadge.jsx` + `RatingTooltip.jsx`):**
   * Render the rating pill inline next to each player in your existing lineup/box-score rows.
   * On hover (desktop) or tap (mobile), pop open `RatingTooltip` listing the player's `breakdown.positive` and `breakdown.negative` plays with exact minute stamps and signed impact deltas—turning the rating from a black box into a live storytelling feature.

## Phase 4: Shadow-Mode Calibration & Rollout
1. **Replay 3–5 historical matches** from your stored play-by-play logs through `MatchRatingEngine` and inspect the top 5 and bottom 5 players per match.
2. **Tune only JSON values (never core formulas):** If goalkeepers consistently rate `0.4` too high or centers rate `0.3` too low in your specific data feed, adjust `mu` or `sigma` in `profiles/*.json` until the distribution centers cleanly around `6.5–6.8` for winning teams and `5.8–6.1` for losing teams.

---

## Copy-Paste Kickoff Prompt for Your IDE Coding Agent

```text
Read `docs/CIR_SPEC.md` completely before writing any code.

Step 1 (Inspect First):
- Inspect our Python backend to locate: (a) where live play-by-play events are ingested/parsed, (b) what fields exist on raw play-by-play events, (c) where match lineups and substitutions are stored, and (d) how live updates are pushed to the JavaScript frontend (WebSocket/SSE/polling).
- Inspect our JavaScript frontend to locate the live match lineup/player row component and WebSocket/state listener.
- Summarize your findings and confirm the exact mapping from our raw feed event types to `CIR_SPEC.md` event types before editing existing files.

Step 2 (Build Sidecar Engine):
- Create the standalone `cir_engine/` Python package strictly following `docs/CIR_SPEC.md` (zero third-party dependencies, full `profiles/football.json` and `profiles/basketball.json`, `event_log` replay for edits/deletions, and `top_positive`/`top_negative` attribution).
- Write and run `pytest` tests verifying all 6 Golden Test Vectors, VAR reversal replay, duplicate `event_id` idempotency, and substitution minute tracking. All tests must pass before wiring into the app.

Step 3 (Minimal Backend & Frontend Integration):
- Implement `cir_engine/adapter.py` to map our existing play-by-play schema without altering existing database schemas or breaking existing API responses.
- Wire `cir_engine` into the live event handler + add a snapshot endpoint `GET /api/matches/{match_id}/ratings`.
- Add the frontend rating state hook, color-tiered `RatingBadge`, and hover/tap `RatingTooltip` showing the top positive/negative match impact events.
```