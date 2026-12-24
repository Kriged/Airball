"""
Airball Multi-Sport Backend
Thin orchestrator that registers sport adapters and shared routes.
"""
import time
import threading
import datetime
import os
from flask import Flask, jsonify, request
from flask_cors import CORS
from backend.core.config import get_allowed_cors_origins, validate_environment
from backend.core.security import SAFE_SLUG_REGEX, register_security_middleware
from backend.core.cache import cache
from backend.sports.registry import register_all_sports
from backend.adapters.thesportsdb import register_routes as register_tsdb
from backend.adapters.espn_nba import _is_manual_cir_engine, compute_nba_cir_snapshot
from backend.adapters.espn_nfl import _is_manual_nfl_cir_engine, compute_nfl_cir_snapshot
from backend.adapters.espn_ufc import _is_manual_ufc_cir_engine, compute_ufc_cir_snapshot
from backend.adapters.mock_football import _is_manual_football_cir_engine, compute_football_cir_snapshot
from backend.cir_engine.registry import cir_registry

app = Flask(__name__)

# Validate environment variables on startup
validate_environment()

# Configure strict session/cookie flags
_secret_key = os.getenv("FLASK_SECRET_KEY")
_is_prod = os.getenv("FLASK_ENV") == "production" or os.getenv("VERCEL") == "1"
# This API does not use Flask sessions. Do not make a missing optional session
# signing key crash an otherwise stateless Vercel function before `/api/health`
# or the scoreboard routes can run. A configured key is still used when present.
if not _secret_key and _is_prod:
    print("[CONFIG] FLASK_SECRET_KEY is not set; using an ephemeral key for this stateless function.")

app.config.update(
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SECURE=True,
    SESSION_COOKIE_SAMESITE="Lax",
    SECRET_KEY=_secret_key or os.urandom(32).hex(),
)

# Strict CORS: only allowed origins (local development + configured domains)
allowed_origins = get_allowed_cors_origins()
CORS(
    app,
    resources={r"/api/*": {"origins": allowed_origins}},
    methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization", "X-Requested-With"],
    supports_credentials=False,
    max_age=86400,
)

# Register security headers, rate limiting, and safe error handling
register_security_middleware(app)


# Vercel's shared CDN performs stale-while-revalidate across all function
# instances. Keep browser freshness short so a tab can still see live scores.
EDGE_TTL_RULES = {
    "/football/standings": (86400, 604800),
    "/football/home": (180, 3600),
    "/football/games/today": (180, 3600),
    "/football/games/": (300, 86400),
    "/football/games": (600, 86400),
    "/apisports/games": (300, 3600),
    "/ufc/events": (120, 600),
    "/ufc/calendar": (300, 1800),
    "/ufc/matchup": (1800, 86400),
    "/ufc/fights": (1800, 86400),
    "/games/today": (45, 300),
    "/playbyplay": (15, 120),
    "/boxscore": (20, 120),
    "/shots": (20, 120),
    "/ratings": (15, 120),
    "/games/": (30, 300),
    "/standings": (1800, 86400),
    "/domestic": (1800, 86400),
    "/europe": (1800, 86400),
    "/stats/": (1800, 86400),
    "/rankings": (3600, 86400),
    "/team/": (600, 3600),
    "/teams": (43200, 86400),
    "/fighter/": (43200, 86400),
    "/fighters": (43200, 86400),
}


@app.after_request
def add_vercel_edge_cache_headers(response):
    """Make successful GET API results shareable by Vercel's Edge CDN."""
    profile = response.headers.pop("X-Airball-Cache-Profile", None)
    if request.method == "GET" and response.status_code == 200:
        if profile == "final":
            response.headers["Cache-Control"] = (
                "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800"
            )
            return response

        s_maxage, stale = 120, 600
        for pattern, values in EDGE_TTL_RULES.items():
            if pattern in request.path:
                s_maxage, stale = values
                break

        # Partition edge SWR cache lifetimes for date-scoped NBA scoreboard requests
        date_param = request.args.get("date")
        if "/games/today" in request.path and date_param:
            clean = date_param.replace("-", "")
            if len(clean) == 8 and clean.isdigit():
                try:
                    import zoneinfo
                    tz_param = request.args.get("tz")
                    try:
                        tz = zoneinfo.ZoneInfo(tz_param) if tz_param else zoneinfo.ZoneInfo("America/New_York")
                    except Exception:
                        tz = zoneinfo.ZoneInfo("America/New_York")
                    target_date = datetime.date(int(clean[:4]), int(clean[4:6]), int(clean[6:8]))
                    today_in_tz = datetime.datetime.now(tz).date()
                    if target_date < today_in_tz:
                        s_maxage, stale = 1800, 86400
                    elif target_date > today_in_tz:
                        s_maxage, stale = 300, 1800
                except ValueError:
                    pass

        response.headers["Cache-Control"] = (
            f"public, max-age=15, s-maxage={s_maxage}, stale-while-revalidate={stale}"
        )
    elif response.status_code >= 400:
        # Error payloads must never become a CDN response for healthy callers.
        response.headers["Cache-Control"] = "no-store"
    return response


# Health check endpoint
@app.route('/api/health')
def health_check():
    return jsonify({
        'status': 'ok',
        'sports': ['nba', 'nfl', 'ufc', 'football'],
        'timestamp': datetime.datetime.now(datetime.timezone.utc).isoformat()
    })


# Register all sport adapters (NBA, NFL, UFC)
_sport_prewarms = register_all_sports(app, cache)

# Register TheSportsDB logo/photo routes
_prewarm_tsdb = register_tsdb(app, cache)


@app.route('/api/matches/<match_id>/ratings')
def match_ratings(match_id):
    """Serve live or cached CIR RATING_SNAPSHOT across supported sports."""
    if not SAFE_SLUG_REGEX.match(match_id or ''):
        return jsonify({"error": "Invalid match ID"}), 400
    sport = (request.args.get("sport") or "nba").strip().lower()
    sport_handlers = {
        "nba": (_is_manual_cir_engine, compute_nba_cir_snapshot, "NBA"),
        "basketball": (_is_manual_cir_engine, compute_nba_cir_snapshot, "NBA"),
        "nfl": (_is_manual_nfl_cir_engine, compute_nfl_cir_snapshot, "NFL"),
        "american_football": (_is_manual_nfl_cir_engine, compute_nfl_cir_snapshot, "NFL"),
        "ufc": (_is_manual_ufc_cir_engine, compute_ufc_cir_snapshot, "UFC"),
        "mma": (_is_manual_ufc_cir_engine, compute_ufc_cir_snapshot, "UFC"),
        "football": (_is_manual_football_cir_engine, compute_football_cir_snapshot, "Football"),
        "soccer": (_is_manual_football_cir_engine, compute_football_cir_snapshot, "Football"),
    }
    snapshot = None
    handler = sport_handlers.get(sport)
    if handler is not None:
        is_manual_fn, compute_fn, label = handler
        if is_manual_fn(match_id):
            snapshot = cir_registry.get_snapshot(match_id)
        else:
            try:
                snapshot = compute_fn(match_id, cache)
            except Exception as e:
                print(f"[CIR] Notice: failed to compute {label} ratings for {match_id}: {e}")
                snapshot = None
    else:
        snapshot = cir_registry.get_snapshot(match_id)
    if snapshot is None:
        return jsonify({"error": "Ratings snapshot not found", "match_id": match_id}), 404
    return jsonify(snapshot), 200


def prewarm_cache():
    """Background thread to prewarm essential endpoints on startup."""
    time.sleep(0.5)
    for sport, prewarm_fn in _sport_prewarms.items():
        try:
            prewarm_fn()
        except Exception as e:
            print(f"[PREWARM] Notice: {sport} prewarm failed: {e}")

    # Prewarm TheSportsDB logos after ESPN data is ready (logos are slow — 30+ calls)
    try:
        _prewarm_tsdb()
    except Exception as e:
        print(f"[PREWARM] Notice: TSDB logo prewarm failed: {e}")


# Background work cannot outlive a Vercel response. CDN SWR and the persisted
# cache cover production; local developers can opt into prewarming explicitly.
if os.getenv("AIRBALL_ENABLE_PREWARM") == "1" and not os.getenv("VERCEL"):
    threading.Thread(target=prewarm_cache, daemon=True).start()

# Disable debug mode for production safety; enable threaded mode
if __name__ == '__main__':
    app.run(debug=False, port=5000, threaded=True)
