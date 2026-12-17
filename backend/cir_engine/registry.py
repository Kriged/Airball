from __future__ import annotations

from collections import OrderedDict
import threading
from typing import Any, Iterable, Optional, Union

from .engine import MatchRatingEngine
from .models import NormalizedEvent


class CIRRegistry:
    """Thread-safe bounded LRU registry of active MatchRatingEngine instances."""

    def __init__(self, max_matches: int = 200) -> None:
        if max_matches < 1:
            raise ValueError("max_matches must be >= 1")
        self.max_matches = int(max_matches)
        self._lock = threading.Lock()
        self._engines: OrderedDict[str, MatchRatingEngine] = OrderedDict()

    def init_match(
        self,
        match_id: str,
        sport: str,
        home_lineup: list[dict[str, Any]],
        away_lineup: list[dict[str, Any]],
        profile_dict: Optional[dict[str, Any]] = None,
        home_team_id: Optional[str] = None,
        away_team_id: Optional[str] = None,
        t_reg: Optional[float] = None,
    ) -> MatchRatingEngine:
        """Create (or replace) a MatchRatingEngine and track it under LRU bounds."""
        key = str(match_id)
        engine = MatchRatingEngine(
            match_id=key,
            sport=sport,
            home_lineup=home_lineup,
            away_lineup=away_lineup,
            profile_dict=profile_dict,
            home_team_id=home_team_id,
            away_team_id=away_team_id,
            t_reg=t_reg,
        )
        with self._lock:
            if key in self._engines:
                self._engines.move_to_end(key)
            self._engines[key] = engine
            while len(self._engines) > self.max_matches:
                self._engines.popitem(last=False)
        return engine

    def get_engine(self, match_id: str) -> Optional[MatchRatingEngine]:
        """Return the active engine for match_id (refreshing LRU position) or None."""
        key = str(match_id)
        with self._lock:
            engine = self._engines.get(key)
            if engine is not None:
                self._engines.move_to_end(key)
            return engine

    def has_match(self, match_id: str) -> bool:
        """Return True if match_id is currently tracked in the registry."""
        key = str(match_id)
        with self._lock:
            return key in self._engines

    def evict_match(self, match_id: str) -> bool:
        """Remove match_id from the registry; return True if it was present."""
        key = str(match_id)
        with self._lock:
            return self._engines.pop(key, None) is not None

    def get_snapshot(self, match_id: str) -> Optional[dict[str, Any]]:
        """Return full RATING_SNAPSHOT for match_id, or None if not tracked."""
        key = str(match_id)
        with self._lock:
            engine = self._engines.get(key)
            if engine is None:
                return None
            self._engines.move_to_end(key)
            return engine.get_snapshot()

    def ingest(
        self,
        event_or_events: Union[NormalizedEvent, Iterable[NormalizedEvent]],
    ) -> Union[dict[str, Any], list[dict[str, Any]]]:
        """Process a single NormalizedEvent or an iterable of NormalizedEvents."""
        if isinstance(event_or_events, NormalizedEvent):
            key = str(event_or_events.match_id)
            with self._lock:
                engine = self._engines.get(key)
                if engine is None:
                    raise KeyError(f"Match {key!r} is not initialized in CIRRegistry")
                self._engines.move_to_end(key)
                return engine.process_event(event_or_events)

        results: list[dict[str, Any]] = []
        with self._lock:
            for event in event_or_events:
                key = str(event.match_id)
                engine = self._engines.get(key)
                if engine is None:
                    raise KeyError(f"Match {key!r} is not initialized in CIRRegistry")
                self._engines.move_to_end(key)
                results.append(engine.process_event(event))
        return results


cir_registry = CIRRegistry()
