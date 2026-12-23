"""
Sport registry — maps sport slugs to their adapters.
Each adapter provides a register_routes(app, cache) function.
"""

from backend.adapters.espn_nba import register_routes as register_nba
from backend.adapters.espn_nfl import register_routes as register_nfl
from backend.adapters.espn_ufc import register_routes as register_ufc
from backend.adapters.balldontlie import register_routes as register_bdl
from backend.adapters.apisports_nfl import register_routes as register_apisports_nfl
from backend.adapters.apisports_football import register_routes as register_apisports_football
from backend.adapters.mock_football import register_routes as register_football


SPORT_ADAPTERS = {
    'nba': register_nba,
    'nfl': register_nfl,
    'ufc': register_ufc,
    'football': register_football,
    'balldontlie': register_bdl,
    'apisports_nfl': register_apisports_nfl,
    'apisports_football': register_apisports_football,
}


def register_all_sports(app, cache):
    """Register all sport adapters' routes on the Flask app and return prewarm functions."""
    prewarm_fns = {}
    for sport, register_fn in SPORT_ADAPTERS.items():
        fn = register_fn(app, cache)
        if callable(fn):
            prewarm_fns[sport] = fn
        print(f"[REGISTRY] Registered {sport.upper()} routes")
    return prewarm_fns
