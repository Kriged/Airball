from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal, Optional


@dataclass
class ImpactAttribution:
    """Single signed play-by-play impact attribution for rating explainability."""

    event_id: str
    clock_minute: float
    event_type: str
    label: str
    impact: float


@dataclass(frozen=True)
class NormalizedEvent:
    """Normalized play-by-play input event consumed by MatchRatingEngine."""

    event_id: str
    match_id: str
    sport: str
    clock_minute: float
    event_type: str
    team_id: str
    primary_player_id: Optional[str] = None
    secondary_player_id: Optional[str] = None
    score_home: int = 0
    score_away: int = 0
    is_home_team: bool = True
    xg: Optional[float] = None
    shot_ep: Optional[float] = None
    x_start: Optional[float] = None
    y_start: Optional[float] = None
    x_end: Optional[float] = None
    y_end: Optional[float] = None
    action: Literal["add", "update", "delete"] = "add"
    label: Optional[str] = None


@dataclass
class PlayerLiveState:
    """Mutable per-player live rating state maintained during a match."""

    player_id: str
    team_id: str
    role: str
    is_on_pitch: bool = False
    last_sub_in_minute: Optional[float] = None
    minutes_played: float = 0.0
    cum_impact: float = 0.0
    team_net_on: float = 0.0
    event_count: int = 0
    z_score: float = 0.0
    rating: float = 6.0
    prev_rating: float = 6.0
    top_positive: list[ImpactAttribution] = field(default_factory=list)
    top_negative: list[ImpactAttribution] = field(default_factory=list)

    @property
    def has_participated(self) -> bool:
        """Return True once finalized/stored minutes_played > 0 or event_count > 0.

        For live in-progress stints prior to sub_out/finalize(), use
        participated_at(clock_minute) to account for active on-pitch elapsed time.
        """
        return self.minutes_played > 0.0 or self.event_count > 0

    def effective_minutes(self, clock_minute: float) -> float:
        """Return active minutes through clock_minute without mutating base minutes."""
        if self.is_on_pitch and self.last_sub_in_minute is not None:
            return self.minutes_played + max(0.0, clock_minute - self.last_sub_in_minute)
        return self.minutes_played

    def participated_at(self, clock_minute: float) -> bool:
        """Return True if the player has active minutes at clock_minute or any event."""
        return self.effective_minutes(clock_minute) > 0.0 or self.event_count > 0
