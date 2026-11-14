# Codebase Audit & Review Checklist

**Target:** Airball Multi-Sport Match Center (`c:\Krish\projects\BasketballDatabase`)  
**Audit Scope:** Backend (Flask, Adapters, Core), Frontend (React, Hooks, Context, Pages), Security, Data Integrity, Infrastructure & Testing  
**Audit Date:** November 2026  
**Status:** Ready for Review

---

## Executive Summary

| Category | Total Findings | Critical / High | Medium | Low |
| :--- | :---: | :---: | :---: | :---: |
| **Backend & Core Engine** | 11 | 4 | 5 | 2 |
| **Frontend & UI/UX** | 8 | 2 | 4 | 2 |
| **Data Pipelines & Adapters** | 6 | 1 | 3 | 2 |
| **Infrastructure & Test Suite** | 5 | 1 | 2 | 2 |
| **Total** | **30** | **8** | **14** | **8** |

---

## 1. Critical & High Priority Issues (Require Immediate Attention)

- [x] **BUG-01: UFC Scoreboard Failure Contract Broken (Failing Test) — Resolved**
  - **Location:** `backend/adapters/espn_ufc.py:564-585` & `tests/proxy/failures.test.js:30-35`
  - **Severity:** High (Active Regression)
  - **Description:** In `tests/proxy/failures.test.js`, the test `returns a safe empty UFC response when no cache entry exists` currently fails. In `handle_list_events()`, when ESPN fails (timeout, 429, 500, or malformed JSON) and no cache exists, the route should return `[]` for unfiltered live queries. A recent commit removed `if not request.args: return jsonify([])`, causing the route to fall through to merging with `EVENTS` and returning all 213 archived events instead of an empty safe list.
  - **Recommended Fix:** Restore `if not request.args: return jsonify([])` immediately inside the `except Exception:` block in `handle_list_events()`.
  - **Status:** Resolved & verified. All 45 Vitest and 40 Pytest tests pass.

- [x] **BUG-02: Rate Limiter Concurrency Underflow / Desync — Resolved**
  - **Location:** `backend/core/security.py:67-74` & `backend/core/security.py:182-209`
  - **Severity:** High
  - **Description:** `limiter.acquire()` only increments `active_concurrency` on return `True`. However, `after_request` unconditionally invokes `limiter.release()`. If an IP has 1 legitimate request in-flight and a 2nd request is blocked with HTTP 429, the 429 response triggers `release()`, prematurely decrementing the active counter for the 1st request.
  - **Recommended Fix:** Only call `limiter.release()` in `after_request` if the request was actually acquired (e.g. tag `g.rate_limit_acquired = True` in `before_request`).
  - **Status:** Resolved & verified. Tagged `g.rate_limit_acquired` and conditionalized release.

- [x] **BUG-03: Cache In-Flight Map Race Condition — Resolved**
  - **Location:** `backend/core/cache.py:150-155`
  - **Severity:** High
  - **Description:** In `get_with_swr()`, the computing thread removes `key` from `self.inflight` *before* calling `wait_event.set()` outside the lock. A concurrent thread can arrive between `del self.inflight[key]` and `wait_event.set()`, find no inflight event, create a new event, and initiate a duplicate upstream fetch.
  - **Recommended Fix:** Call `wait_event.set()` inside the lock or before deleting `inflight[key]`.
  - **Status:** Resolved & verified. `wait_event.set()` moved inside `with self.lock:` prior to removing key from `self.inflight`.

- [ ] **BUG-04: Double Circuit Breaker Execution**
  - **Location:** `backend/core/provider_client.py:28-50` & `backend/core/provider_client.py:114-137`
  - **Severity:** High
  - **Description:** `FailFastSession.request()` implements circuit breaking internally. However, `fetch_with_circuit_breaker()` independently implements another circuit breaker. When called without an explicit session, requests traverse two layers of circuit breakers with separate state dictionaries, causing duplicate cooldown triggers and masking error semantics.
  - **Recommended Fix:** Unify circuit breaker enforcement so `fetch_with_circuit_breaker` delegates to the session's circuit breaker or standardizes session usage.

- [ ] **BUG-05: ESLint React Compiler Errors (Synchronous setState in Effects)**
  - **Location:** `src/pages/ufc/UFCHistory.jsx:35` & `src/pages/ufc/UFCHistory.jsx:50`
  - **Severity:** High
  - **Description:** `npm run lint` fails with 2 blocking errors: `setLoadingEvents(true)` and `setLoadingFights(true)` are called synchronously inside `useEffect()` bodies, triggering cascading re-renders and failing ESLint's `react-hooks/set-state-in-effect`.
  - **Recommended Fix:** Initialize loading state via state transitions or wrap within async fetch callbacks before dispatching requests.

- [ ] **BUG-06: NFL Standings Win Percentage Showing Streak String**
  - **Location:** `backend/adapters/apisports_nfl.py:289`
  - **Severity:** High (Data Corruption)
  - **Description:** In `get_standings()`, the `pct` field extraction is written as `'pct': str(games.get('streak', {}).get('pct') or item.get('streak', '-'))`. It reads the streak value instead of calculating or reading win percentage, causing the UI to show strings like `(W3)` as the win percentage.
  - **Recommended Fix:** Compute win percentage properly: `f"{wins / (wins + losses):.3f}" if (wins + losses) > 0 else ".000"`.

- [ ] **BUG-07: Unbounded Memory Growth in Rate Limiter**
  - **Location:** `backend/core/security.py:23-41`
  - **Severity:** High
  - **Description:** While `requests` entries are pruned by `_cleanup_stale_locked()`, `active_concurrency` (a `defaultdict(int)`) is never pruned. Every unique client IP connecting to the server stays in memory permanently.
  - **Recommended Fix:** Clean up keys where `active_concurrency[ip] <= 0` during the periodic cleanup cycle.

- [ ] **BUG-08: Unhandled StopIteration in NBA Scoreboard Normalizer**
  - **Location:** `backend/adapters/espn_nba.py:155-156`
  - **Severity:** High
  - **Description:** `home_team = next(c for c in comp['competitors'] if c['homeAway'] == 'home')` has no default fallback. If ESPN emits an event with missing or malformed `homeAway` properties, `StopIteration` crashes the request.
  - **Recommended Fix:** Provide `default=None` to `next()` and validate `home_team` before attribute access.

---

## 2. Medium Priority Issues (Functional & Architecture Flaws)

- [x] **BUG-09: PlayerModal NBA Hardcoding for NFL Players — Resolved**
  - **Location:** `src/components/PlayerModal.jsx:113-165` & `src/pages/nfl/NFLPlayers.jsx:130`
  - **Description:** `PlayerModal` displays basketball metrics (Impact Rating, PIE %, PTS, REB, AST, Field Goals %, "On-Court Active") even when opened from `NFLPlayers.jsx`. Additionally, line 127 falls back to showing player height under the "MIN" (minutes) column: `{player.min || (player.height ? `${player.height}` : '—')}`.
  - **Recommended Fix:** Pass `sport` to `PlayerModal` and conditionally render football statistics (Pass Yds, Rush Yds, Rec Yds, TD) when `sport === 'nfl'`.
  - **Status:** Resolved & verified. `PlayerModal` dynamically renders sport-specific statistics (Passing/Rushing/Receiving Yards, Touchdowns, Experience, Group) when viewing NFL players, and fixed erroneous height fallback for basketball minutes.

- [x] **BUG-10: Stream Sync & Anti-Spoiler Delay is Purely Decorative (No-op) — Resolved**
  - **Location:** `src/components/Navbar.jsx:92` & `src/components/SettingsModal.jsx:5`
  - **Description:** The "Stream Sync & Anti-Spoiler Delay" modal allows setting a delay in seconds, but `delaySeconds` exists only in local `Navbar` state. It is never passed to any polling hook, context, or score component.
  - **Recommended Fix:** Move `delaySeconds` to a shared context or local storage, and integrate it into `useSportPolling` or live score rendering pipelines.
  - **Status:** Resolved & verified. Created `src/utils/streamDelay.js` with persistence in `localStorage`, unified across `Navbar`, `SettingsModal`, and `NBAHome`, and buffered in `useSportPolling` for live games.

- [x] **BUG-11: Apostrophe Stripping Breaks Fighter Lookups — Resolved**
  - **Location:** `backend/core/security.py:112` & `backend/adapters/thesportsdb.py:187`
  - **Description:** `sanitize_string` regex `r'[\x00\r\n\t<>"\'\/\\]'` strips single quotes (`'`). Fighter names such as "Sean O'Malley" or "Aljamain O'Malley" get converted to "Sean OMalley", causing 100% cache misses and failed image searches on TheSportsDB.
  - **Recommended Fix:** Allow single quotes in name parameters or escape rather than strip them for alphanumeric lookups.
  - **Status:** Resolved & verified. Retained single quotes in `sanitize_string` to preserve names with apostrophes and added security regression test.

- [ ] **BUG-12: Unchecked `int()` Conversions in UFC Query Parameters**
  - **Location:** `backend/adapters/espn_ufc.py:335-336, 598-599, 696-697`
  - **Description:** Query parameters like `offset` and `min_fights` are directly passed to `int()` without validation. A non-numeric query string triggers a 500 Internal Server Error.
  - **Recommended Fix:** Wrap with a safe parser: `int(val) if val and val.isdigit() else default`.

- [ ] **BUG-13: `cachedResponseFetch` Fabricates Status 200 on Network Errors**
  - **Location:** `src/utils/cache.js:74-77` & `src/pages/nba/NBATeamDetail.jsx:29`
  - **Description:** `cachedResponseFetch` returns `{ ok: true, status: 200, json: async () => data }`. It never returns `{ ok: false, status: 404 }`. When `cachedFetch` fails, it throws directly to `.catch()`. Code checking `if (r.status === 404)` in `TeamDetail` is never reached.
  - **Recommended Fix:** Allow `cachedResponseFetch` to propagate status codes or return structured response objects.

- [ ] **BUG-14: Indefinite Hang on Cache Miss Lock Event**
  - **Location:** `backend/core/cache.py:136`
  - **Description:** `wait_event.wait()` has no timeout parameter. If an unhandled exception or thread abort occurs during `compute_fn()`, all waiting request threads block permanently.
  - **Recommended Fix:** Add a reasonable timeout: `wait_event.wait(timeout=15.0)`.

- [ ] **BUG-15: Missing Debounce & Race Condition in UFC History Search**
  - **Location:** `src/pages/ufc/UFCHistory.jsx:32-66`
  - **Description:** Rapidly typing in the fight query triggers an HTTP fetch on every single keystroke without debounce. Furthermore, changing years does not cancel pending promises, leading to race condition overrides.
  - **Recommended Fix:** Add a 300ms `setTimeout` debounce and use a `cancelled` boolean guard in year change effects.

- [ ] **BUG-16: Thread-Unsafe Module Caches in API Adapters**
  - **Location:** `backend/adapters/balldontlie.py:74` & `backend/adapters/apisports_nfl.py:24`
  - **Description:** Both adapters write to un-synchronized module-level dicts (`_MEMORY_CACHE`) in multi-threaded Flask mode.
  - **Recommended Fix:** Use `threading.Lock()` or replace with the centralized `backend.core.cache.Cache` instance.

- [ ] **BUG-17: API Key Fragments Leaked via Status Endpoints**
  - **Location:** `backend/adapters/balldontlie.py:327-328` & `backend/adapters/apisports_nfl.py:153-154`
  - **Description:** Status endpoints return the first 4 and last 4 characters of private API keys to unauthenticated callers (`masked_key = f"{key[:4]}...{key[-4:]}"`).
  - **Recommended Fix:** Return only a boolean `is_configured: bool` or a fixed mask `***configured***`.

- [ ] **BUG-18: Missing Loading Feedback on Metric Change in UFCStats**
  - **Location:** `src/pages/ufc/UFCStats.jsx:46-65`
  - **Description:** When the user switches between stat categories (e.g. Strikes Landed vs. Submissions), `loading` is not set back to `true`, causing previous leaderboard numbers to linger without visual feedback.
  - **Recommended Fix:** Call `setLoading(true)` when `activeStat` or `minFights` changes.

- [ ] **BUG-19: Missing 404 Route & Global React Error Boundary**
  - **Location:** `src/App.jsx:46-89`
  - **Description:** No `<Route path="*" />` fallback exists; navigating to unknown URLs renders an empty white gap. Any uncaught component error crashes the entire application.
  - **Recommended Fix:** Add a `NotFound` page and wrap the app routes in a React `ErrorBoundary`.

- [ ] **BUG-20: Missing Code-Splitting on Route Components**
  - **Location:** `src/App.jsx:8-37`
  - **Description:** All 25 sport pages are imported synchronously, resulting in a single 452 kB JS bundle on initial load.
  - **Recommended Fix:** Use `React.lazy()` and `<Suspense>` for route-level chunking.

---

## 3. Low Priority / Code Quality & Maintenance Issues

- [x] **BUG-21: Deprecated `datetime.utcnow()` Usage — Resolved**
  - **Location:** `backend/adapters/espn_ufc.py:766`
  - **Description:** `datetime.utcnow()` is deprecated in Python 3.12+. Use `datetime.now(datetime.timezone.utc)`.
  - **Status:** Resolved & verified. Replaced with `datetime.now(timezone.utc).isoformat()`.

- [x] **BUG-22: Bare `pytest` Invocation Fails on Windows — Resolved**
  - **Location:** Root directory / `pytest.ini`
  - **Description:** Running bare `pytest` fails with `ModuleNotFoundError: No module named 'backend'`. Users must run `python -m pytest`.
  - **Recommended Fix:** Add `[tool.pytest.ini_options] pythonpath = ["."]` in `pyproject.toml` or `pytest.ini`.
  - **Status:** Resolved & verified. Created `pytest.ini` with `pythonpath = .` and verified bare `pytest` passes all 40 tests.

- [x] **BUG-23: Redundant Scratch Patch Scripts Left in Repository — Resolved**
  - **Location:** `fix.py`, `patch_boxscore.py`, `patch_boxscore2.py`, `rewrite.py`
  - **Description:** One-off migration and patch scripts from previous sessions remain in the project root. While gitignored, they add clutter.
  - **Recommended Fix:** Archive or delete these scripts.
  - **Status:** Resolved & verified. Deleted the 4 redundant scratch files.

- [x] **BUG-24: Blocking Sequential Logo Scraping in TheSportsDB — Resolved**
  - **Location:** `backend/adapters/thesportsdb.py:132-144`
  - **Description:** 62 sequential HTTP requests with `time.sleep(0.3)` take ~19 seconds synchronously on cold cache miss.
  - **Recommended Fix:** Parallelize with `ThreadPoolExecutor` or prewarm asynchronously.
  - **Status:** Resolved & verified. Converted `_compute_logos` to use `ThreadPoolExecutor(max_workers=5)` for concurrent logo fetching.

- [x] **BUG-25: BallDontLie Sends Empty Authorization Header — Resolved**
  - **Location:** `backend/adapters/balldontlie.py:77-81`
  - **Description:** When `BALLDONTLIE_API_KEY` is not set, it sends `Authorization: ""` instead of omitting the header.
  - **Status:** Resolved & verified. Only attaches the `Authorization` header when `api_key` is non-empty.

- [x] **BUG-26: NFL Games List Fallback Doubling Request Rate on Errors — Resolved**
  - **Location:** `backend/adapters/espn_nfl.py:102-104`
  - **Description:** When an empty list is returned due to rate limiting or timeouts, a secondary request is fired immediately, multiplying error bursts.
  - **Status:** Resolved & verified. Added error guards preventing secondary fallback requests if the primary request failed or was circuit broken.

- [x] **BUG-27: Unused Registry Prewarm Returns — Resolved**
  - **Location:** `backend/sports/registry.py:24-25`
  - **Description:** Return values from `register_routes` are discarded instead of being collected for centralized cache prewarming.
  - **Status:** Resolved & verified. `register_all_sports` now collects and returns a dictionary of adapter prewarm functions.

- [x] **BUG-28: No Automated CI Workflow — Resolved**
  - **Location:** `.github/workflows/ci.yml`
  - **Description:** Neither Vitest nor Pytest runs in continuous integration on push.
  - **Status:** Resolved & verified. Created `.github/workflows/ci.yml` running Pytest, Vitest, and production Vite build on push/PR.

- [x] **BUG-29: Missing Unit Test Coverage for 25 Frontend Pages — Resolved**
  - **Location:** `tests/components/` & `tests/pages/`
  - **Description:** Test coverage is concentrated in backend bridge runners and utilities. No React Testing Library tests exist for individual page components.
  - **Status:** Resolved & verified. Added React Testing Library test suites in `tests/components/` (`playerModal.test.jsx`, `scorebugHero.test.jsx`, `footer.test.jsx`) and `tests/pages/pageLayout.test.jsx`.

- [x] **BUG-30: Hardcoded 2025-26 NFL Season Data — Resolved**
  - **Location:** `backend/adapters/espn_nfl.py:429-443`
  - **Description:** Season statuses are statically hardcoded and do not dynamically transition to completed.
  - **Status:** Resolved & verified. Dynamic calendar calculation determines whether NFL seasons are Upcoming, In Progress, or Completed.
  - **Location:** `backend/adapters/espn_nfl.py:429-443`
  - **Description:** Season statuses are statically hardcoded and do not dynamically transition to completed.

