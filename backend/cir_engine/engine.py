from __future__ import annotations

import math
from typing import Any, Optional

from .math_core import (
    compute_cohesion_bonus,
    compute_event_delta_v,
    compute_event_impact,
    compute_leverage,
    compute_z_score,
    load_profile,
    map_z_to_rating,
)
from .models import ImpactAttribution, NormalizedEvent, PlayerLiveState

_FOOTBALL_ROLE_ALIASES: dict[str, str] = {
    "G": "GK",
    "GK": "GK",
    "GOALKEEPER": "GK",
    "D": "DEF",
    "DEF": "DEF",
    "DEFENDER": "DEF",
    "CB": "DEF",
    "LB": "DEF",
    "RB": "DEF",
    "LWB": "DEF",
    "RWB": "DEF",
    "WB": "DEF",
    "SW": "DEF",
    "M": "MID",
    "MID": "MID",
    "MIDFIELDER": "MID",
    "CM": "MID",
    "CDM": "MID",
    "CAM": "MID",
    "DM": "MID",
    "AM": "MID",
    "LM": "MID",
    "RM": "MID",
    "MF": "MID",
    "F": "FWD",
    "FWD": "FWD",
    "FORWARD": "FWD",
    "ST": "FWD",
    "CF": "FWD",
    "LW": "FWD",
    "RW": "FWD",
    "SS": "FWD",
    "W": "FWD",
    "WF": "FWD",
    "ATT": "FWD",
}

_BASKETBALL_ROLE_ALIASES: dict[str, str] = {
    "G": "G",
    "PG": "G",
    "SG": "G",
    "GUARD": "G",
    "G-F": "G",
    "F": "F",
    "SF": "F",
    "PF": "F",
    "FORWARD": "F",
    "F-G": "F",
    "F-C": "F",
    "C": "C",
    "CENTER": "C",
    "C-F": "C",
}

_NFL_ROLE_ALIASES: dict[str, str] = {
    "QB": "QB",
    "RB": "RB",
    "FB": "RB",
    "HB": "RB",
    "WR": "WR",
    "TE": "TE",
    "OL": "OL",
    "OT": "OL",
    "OG": "OL",
    "C": "OL",
    "LT": "OL",
    "RT": "OL",
    "LG": "OL",
    "RG": "OL",
    "G": "OL",
    "T": "OL",
    "LS": "OL",
    "IDL": "IDL",
    "DT": "IDL",
    "NT": "IDL",
    "DL": "IDL",
    "EDGE": "EDGE",
    "DE": "EDGE",
    "OLB": "EDGE",
    "LB": "LB",
    "ILB": "LB",
    "MLB": "LB",
    "CB": "CB",
    "DB": "CB",
    "S": "S",
    "FS": "S",
    "SS": "S",
    "K": "K",
    "PK": "K",
    "P": "P",
}

_UFC_ROLE_ALIASES: dict[str, str] = {
    "STRIKER": "STRIKER",
    "BOXER": "STRIKER",
    "KICKBOXER": "STRIKER",
    "MUAY THAI": "STRIKER",
    "GRAPPLER": "GRAPPLER",
    "WRESTLER": "GRAPPLER",
    "BJJ": "GRAPPLER",
    "SAMBO": "GRAPPLER",
    "JUDO": "GRAPPLER",
    "ALLROUND": "ALLROUND",
    "ALLROUNDER": "ALLROUND",
    "MIXED": "ALLROUND",
    "MMA": "ALLROUND",
}

_SPORT_ROLE_ALIASES: dict[str, dict[str, str]] = {
    "basketball": _BASKETBALL_ROLE_ALIASES,
    "nfl": _NFL_ROLE_ALIASES,
    "ufc": _UFC_ROLE_ALIASES,
}

_ADMIN_EVENT_TYPES = frozenset({"sub_in", "sub_out", "clock_tick"})
_EMPTY_SET: set[str] = set()


def _infer_team_id(lineup: list[dict[str, Any]], fallback: str) -> str:
    for entry in lineup:
        tid = entry.get("team_id")
        if tid is not None and str(tid) != "":
            return str(tid)
    return fallback


class MatchRatingEngine:
    """
    Deterministic real-time CIR v1.0 rating engine for a single match.

    Maintains O(1) incremental updates for monotonic additions and O(N)
    deterministic full-match replay on updates, deletions, or out-of-order events.
    """

    def __init__(
        self,
        match_id: str,
        sport: str,
        home_lineup: list[dict[str, Any]],
        away_lineup: list[dict[str, Any]],
        profile_dict: Optional[dict[str, Any]] = None,
        home_team_id: Optional[str] = None,
        away_team_id: Optional[str] = None,
        t_reg: Optional[float] = None,
    ) -> None:
        self.match_id = str(match_id)
        self.sport = str(sport)
        base_profile = (
            profile_dict if profile_dict is not None else load_profile(self.sport)
        )
        if t_reg is not None:
            self.profile = dict(base_profile)
            self.profile["t_reg"] = float(t_reg)
        else:
            self.profile = base_profile
        # Pre-cache scalar profile constants and event specs for fast O(1) / replay paths
        self._t_reg = float(self.profile["t_reg"])
        self._t_std = float(self.profile.get("t_std", 90.0))
        self._m_0 = float(self.profile.get("m_0", 25.0))
        self._m_prov = float(self.profile.get("m_prov", 15.0))
        self._sigma_margin = float(self.profile["sigma_margin"])
        self._epsilon = float(self.profile["epsilon"])
        self._baseline_delta_wp = float(self.profile["baseline_delta_wp"])
        self._leverage_min = float(self.profile["leverage_min"])
        self._leverage_max = float(self.profile["leverage_max"])
        self._lambda_err = float(self.profile.get("lambda_err", 1.35))
        self._gamma = float(self.profile.get("gamma_cohesion", 0.0))
        self._has_xt_grid = bool(self.profile.get("xt_grid"))
        self._events_table: dict[str, dict[str, Any]] = self.profile.get("events", {})
        self._fast_events: dict[str, tuple[float, float, bool, bool, float, str]] = {
            etype: (
                float(spec.get("delta_v", 0.0)),
                float(spec.get("secondary_delta_v", 0.0)),
                bool(spec.get("is_unforced_error", False)),
                bool(spec.get("affects_cohesion", False)),
                float(spec.get("cohesion_val", 0.0))
                if spec.get("affects_cohesion", False)
                else 0.0,
                etype.replace("_", " ").capitalize(),
            )
            for etype, spec in self._events_table.items()
        }
        roles_dict: dict[str, dict[str, Any]] = self.profile.get("roles", {})
        default_role_spec = roles_dict.get("DEFAULT") or {"mu": 0.0, "sigma": 1.0}
        self._role_params_cache: dict[str, tuple[float, float]] = {
            rname: (float(rspec["mu"]), float(rspec["sigma"]))
            for rname, rspec in roles_dict.items()
        }
        self._default_role_params: tuple[float, float] = (
            float(default_role_spec["mu"]),
            float(default_role_spec["sigma"]),
        )
        self.home_team_id = (
            str(home_team_id)
            if home_team_id is not None
            else _infer_team_id(home_lineup, "home")
        )
        self.away_team_id = (
            str(away_team_id)
            if away_team_id is not None
            else _infer_team_id(away_lineup, "away")
        )

        self._lineup_specs: list[tuple[str, str, str, bool, Optional[str]]] = []
        self._player_names: dict[str, str] = {}
        self._parse_lineup(home_lineup, self.home_team_id)
        self._parse_lineup(away_lineup, self.away_team_id)

        self._players: dict[str, PlayerLiveState] = {}
        self._on_pitch: dict[str, set[str]] = {}
        self._on_pitch_states: dict[str, dict[str, PlayerLiveState]] = {}
        self._event_log: dict[str, NormalizedEvent] = {}
        self._insertion_order: dict[str, int] = {}
        self._seq_counter: int = 0
        self._last_clock_minute: float = 0.0
        self._current_clock_minute: float = 0.0
        self._current_leverage: float = 1.0

        self._reset_to_kickoff()

    def _normalize_role(self, raw_role: Any) -> str:
        roles = self.profile.get("roles", {})
        if raw_role is None:
            return "DEFAULT" if "DEFAULT" in roles else next(iter(roles), "DEFAULT")

        token = str(raw_role).strip().upper()
        if token in roles:
            return token

        aliases = _SPORT_ROLE_ALIASES.get(self.sport, _FOOTBALL_ROLE_ALIASES)
        if token in aliases and aliases[token] in roles:
            return aliases[token]

        for sep in ("/", "-", ",", " "):
            if sep in token:
                first = token.split(sep, 1)[0].strip()
                if first in roles:
                    return first
                if first in aliases and aliases[first] in roles:
                    return aliases[first]

        return "DEFAULT" if "DEFAULT" in roles else next(iter(roles), "DEFAULT")

    def _parse_lineup(self, lineup: list[dict[str, Any]], default_team_id: str) -> None:
        default_starters = (
            5 if self.sport == "basketball" else (1 if self.sport == "ufc" else 11)
        )
        for idx, entry in enumerate(lineup):
            raw_pid = entry.get("player_id")
            if raw_pid is None:
                raw_pid = entry.get("id")
            if raw_pid is None:
                raise ValueError("Lineup entry must include 'player_id' or 'id'")
            player_id = str(raw_pid)

            raw_tid = entry.get("team_id")
            team_id = (
                str(raw_tid)
                if raw_tid is not None and str(raw_tid) != ""
                else default_team_id
            )

            raw_role = (
                entry.get("role")
                or entry.get("pos")
                or entry.get("position")
            )
            role = self._normalize_role(raw_role)

            if "is_starter" in entry:
                is_starter = bool(entry["is_starter"])
            elif "starter" in entry:
                is_starter = bool(entry["starter"])
            else:
                is_starter = idx < default_starters

            name = entry.get("name") or entry.get("player_name")
            name_str = str(name) if name is not None else None
            if name_str is not None:
                self._player_names[player_id] = name_str

            self._lineup_specs.append((player_id, team_id, role, is_starter, name_str))

    def _reset_to_kickoff(self) -> None:
        self._players = {}
        self._on_pitch = {
            self.home_team_id: set(),
            self.away_team_id: set(),
        }
        self._on_pitch_states = {
            self.home_team_id: {},
            self.away_team_id: {},
        }
        for player_id, team_id, role, is_starter, _ in self._lineup_specs:
            self._on_pitch.setdefault(team_id, set())
            self._on_pitch_states.setdefault(team_id, {})
            state = PlayerLiveState(
                player_id=player_id,
                team_id=team_id,
                role=role,
                is_on_pitch=is_starter,
                last_sub_in_minute=0.0 if is_starter else None,
            )
            self._players[player_id] = state
            if is_starter:
                self._on_pitch[team_id].add(player_id)
                self._on_pitch_states[team_id][player_id] = state

        self._current_clock_minute = 0.0
        self._last_clock_minute = 0.0
        self._current_leverage = compute_leverage(0, 0, 0.0, self.profile)

    def register_player(
        self,
        player_id: str,
        team_id: Optional[str] = None,
        role: Optional[str] = None,
        is_starter: bool = False,
        name: Optional[str] = None,
    ) -> PlayerLiveState:
        """Register a late-discovered player so state and replays remain deterministic."""
        pid = str(player_id)
        if pid in self._players:
            if name is not None and pid not in self._player_names:
                self._player_names[pid] = str(name)
            return self._players[pid]

        tid = (
            str(team_id)
            if team_id is not None and str(team_id) != ""
            else self.home_team_id
        )
        norm_role = self._normalize_role(role)
        name_str = str(name) if name is not None else None
        if name_str is not None:
            self._player_names[pid] = name_str

        self._lineup_specs.append((pid, tid, norm_role, bool(is_starter), name_str))
        self._on_pitch.setdefault(tid, set())
        self._on_pitch_states.setdefault(tid, {})
        state = PlayerLiveState(
            player_id=pid,
            team_id=tid,
            role=norm_role,
            is_on_pitch=bool(is_starter),
            last_sub_in_minute=0.0 if is_starter else None,
        )
        self._players[pid] = state
        if is_starter:
            self._on_pitch[tid].add(pid)
            self._on_pitch_states[tid][pid] = state
        return state

    def _role_params(self, role: str) -> tuple[float, float]:
        return self._role_params_cache.get(role, self._default_role_params)

    def _recalculate_player(self, state: PlayerLiveState, clock_minute: float) -> None:
        if not state.participated_at(clock_minute):
            state.z_score = 0.0
            state.rating = 6.0
            return

        eff_min = state.effective_minutes(clock_minute)
        mu_role, sigma_role = self._role_params(state.role)
        cohesion = compute_cohesion_bonus(state.team_net_on, self._gamma, sigma_role)
        total_impact = state.cum_impact + cohesion
        state.z_score = compute_z_score(
            total_impact, eff_min, mu_role, sigma_role, self._t_std, self._m_0
        )
        state.rating = map_z_to_rating(state.z_score)

    def _recalculate_all(self, clock_minute: float) -> None:
        for state in self._players.values():
            self._recalculate_player(state, clock_minute)

    def _resolve_acting_team(self, event: NormalizedEvent) -> str:
        if event.team_id in self._on_pitch:
            return event.team_id
        return self.home_team_id if event.is_home_team else self.away_team_id

    @staticmethod
    def _insert_top3_attr(
        lst: list[ImpactAttribution],
        sign: float,
        event_id: str,
        clock_minute: float,
        event_type: str,
        label: str,
        impact: float,
    ) -> None:
        key = (sign * impact, clock_minute, event_id)
        n = len(lst)
        if n == 3:
            w = lst[2]
            if key >= (sign * w.impact, w.clock_minute, w.event_id):
                return
            attr = ImpactAttribution(event_id, clock_minute, event_type, label, impact)
            w0 = lst[0]
            if key < (sign * w0.impact, w0.clock_minute, w0.event_id):
                lst[2], lst[1], lst[0] = lst[1], w0, attr
            else:
                w1 = lst[1]
                if key < (sign * w1.impact, w1.clock_minute, w1.event_id):
                    lst[2], lst[1] = w1, attr
                else:
                    lst[2] = attr
            return

        attr = ImpactAttribution(event_id, clock_minute, event_type, label, impact)
        if n == 0:
            lst.append(attr)
        elif n == 1:
            w0 = lst[0]
            if key < (sign * w0.impact, w0.clock_minute, w0.event_id):
                lst.insert(0, attr)
            else:
                lst.append(attr)
        else:
            w0 = lst[0]
            if key < (sign * w0.impact, w0.clock_minute, w0.event_id):
                lst.insert(0, attr)
            else:
                w1 = lst[1]
                if key < (sign * w1.impact, w1.clock_minute, w1.event_id):
                    lst.insert(1, attr)
                else:
                    lst.append(attr)

    @staticmethod
    def _record_attribution(
        state: PlayerLiveState,
        event_id: str,
        clock_minute: float,
        event_type: str,
        label: str,
        impact: float,
    ) -> None:
        if impact > 0.0:
            MatchRatingEngine._insert_top3_attr(
                state.top_positive, -1.0, event_id, clock_minute, event_type, label, impact
            )
        elif impact < 0.0:
            MatchRatingEngine._insert_top3_attr(
                state.top_negative, 1.0, event_id, clock_minute, event_type, label, impact
            )

    def _sub_in_player(self, player_id: str, clock_minute: float) -> None:
        state = self._players.get(player_id)
        if state is None:
            return
        if not state.is_on_pitch:
            state.is_on_pitch = True
            state.last_sub_in_minute = clock_minute
            self._on_pitch.setdefault(state.team_id, set()).add(player_id)
            self._on_pitch_states.setdefault(state.team_id, {})[player_id] = state

    def _sub_out_player(self, player_id: str, clock_minute: float) -> None:
        state = self._players.get(player_id)
        if state is None:
            return
        if state.is_on_pitch:
            if state.last_sub_in_minute is not None:
                state.minutes_played += max(0.0, clock_minute - state.last_sub_in_minute)
            state.is_on_pitch = False
            state.last_sub_in_minute = None
            self._on_pitch.get(state.team_id, set()).discard(player_id)
            self._on_pitch_states.get(state.team_id, {}).pop(player_id, None)

    def _fast_leverage(
        self, score_home: int, score_away: int, clock_minute: float
    ) -> float:
        t_reg = self._t_reg
        tau = 1.0 - (clock_minute / t_reg) if (t_reg > 0.0 and clock_minute < t_reg) else 0.0
        denom = self._sigma_margin * math.sqrt(tau + self._epsilon)
        if denom <= 0.0:
            delta_wp = 0.0
        else:
            abs_margin = abs(score_home - score_away)
            e_plus = -(abs_margin + 1.0) / denom
            if e_plus < -500.0:
                e_plus = -500.0
            elif e_plus > 500.0:
                e_plus = 500.0
            e_minus = -(abs_margin - 1.0) / denom
            if e_minus < -500.0:
                e_minus = -500.0
            elif e_minus > 500.0:
                e_minus = 500.0
            wp_plus = 1.0 / (1.0 + math.exp(e_plus))
            wp_minus = 1.0 / (1.0 + math.exp(e_minus))
            delta_wp = (wp_plus - wp_minus) / 2.0

        raw = delta_wp / self._baseline_delta_wp if self._baseline_delta_wp > 0.0 else 1.0
        if raw < self._leverage_min:
            return self._leverage_min
        if raw > self._leverage_max:
            return self._leverage_max
        return raw

    def _apply_event_state(
        self, event: NormalizedEvent, track_affected: bool = True
    ) -> set[str]:
        """Mutate player and match state for one event; return affected player IDs."""
        clock_min = event.clock_minute
        if clock_min > self._current_clock_minute:
            self._current_clock_minute = clock_min
        if clock_min > self._last_clock_minute:
            self._last_clock_minute = clock_min

        leverage = self._fast_leverage(event.score_home, event.score_away, clock_min)
        self._current_leverage = leverage

        affected: set[str] = set() if track_affected else _EMPTY_SET
        etype = event.event_type
        players = self._players

        if etype == "clock_tick":
            if track_affected:
                for pids in self._on_pitch.values():
                    affected.update(pids)
            return affected

        p_id = event.primary_player_id
        s_id = event.secondary_player_id

        if etype == "sub_in":
            if p_id and p_id in players:
                self._sub_in_player(p_id, clock_min)
                if track_affected:
                    affected.add(p_id)
            if s_id and s_id in players:
                self._sub_out_player(s_id, clock_min)
                if track_affected:
                    affected.add(s_id)
            return affected

        if etype == "sub_out":
            if p_id and p_id in players:
                self._sub_out_player(p_id, clock_min)
                if track_affected:
                    affected.add(p_id)
            return affected

        spec = self._fast_events.get(etype)
        if (
            spec is not None
            and event.xg is None
            and event.shot_ep is None
            and (not self._has_xt_grid or event.x_start is None)
        ):
            primary_dv, spec_sec_dv, is_unforced_error, affects_cohesion, cohesion_val, default_label = spec
            secondary_dv = spec_sec_dv if s_id else 0.0
            in_events_table = True
        else:
            primary_dv, secondary_dv, is_unforced_error, cohesion_val = (
                compute_event_delta_v(event, self.profile)
            )
            affects_cohesion = (
                spec[3] if spec is not None else False
            ) or (cohesion_val != 0.0)
            in_events_table = spec is not None
            default_label = (
                spec[5]
                if spec is not None
                else etype.replace("_", " ").capitalize()
            )

        lambda_err = self._lambda_err
        attr_label = event.label if event.label else default_label

        if p_id and p_id in players:
            p_state = players[p_id]
            p_impact = (
                lambda_err * leverage * primary_dv
                if (primary_dv < 0.0 and is_unforced_error)
                else leverage * primary_dv
            )
            p_state.cum_impact += p_impact
            if in_events_table or p_impact != 0.0:
                p_state.event_count += 1
            if p_impact != 0.0:
                self._record_attribution(
                    p_state,
                    event.event_id,
                    clock_min,
                    etype,
                    attr_label,
                    p_impact,
                )
            if track_affected:
                affected.add(p_id)

        if s_id and s_id in players:
            s_state = players[s_id]
            s_impact = leverage * secondary_dv
            if s_impact != 0.0:
                s_state.cum_impact += s_impact
                s_state.event_count += 1
                self._record_attribution(
                    s_state,
                    event.event_id,
                    clock_min,
                    etype,
                    attr_label,
                    s_impact,
                )
                if track_affected:
                    affected.add(s_id)

        if etype == "red_card" and p_id and p_id in players:
            self._sub_out_player(p_id, clock_min)
            if track_affected:
                affected.add(p_id)

        if affects_cohesion and cohesion_val != 0.0:
            acting_team = (
                event.team_id
                if event.team_id in self._on_pitch_states
                else (self.home_team_id if event.is_home_team else self.away_team_id)
            )
            team_delta = leverage * cohesion_val
            for tid, state_map in self._on_pitch_states.items():
                delta = team_delta if tid == acting_team else -team_delta
                for p_state in state_map.values():
                    p_state.team_net_on += delta
                    if track_affected:
                        affected.add(p_state.player_id)

        return affected

    def _serialize_player(self, state: PlayerLiveState) -> dict[str, Any]:
        eff_min = state.effective_minutes(self._current_clock_minute)
        m_prov = self._m_prov
        has_participated = state.participated_at(self._current_clock_minute)
        payload: dict[str, Any] = {
            "rating": 6.0 if not has_participated else state.rating,
            "delta": round(state.rating - state.prev_rating, 1),
            "z_score": 0.0 if not has_participated else round(state.z_score, 4),
            "minutes_played": round(eff_min, 2),
            "is_provisional": eff_min < m_prov,
            "is_on_pitch": state.is_on_pitch,
            "has_participated": has_participated,
            "breakdown": {
                "positive": [
                    {
                        "minute": attr.clock_minute,
                        "label": attr.label,
                        "impact": round(attr.impact, 4),
                    }
                    for attr in state.top_positive
                ],
                "negative": [
                    {
                        "minute": attr.clock_minute,
                        "label": attr.label,
                        "impact": round(attr.impact, 4),
                    }
                    for attr in state.top_negative
                ],
            },
        }
        if state.player_id in self._player_names:
            payload["name"] = self._player_names[state.player_id]
        return payload

    def _build_update_payload(
        self, player_ids: set[str] | list[str], duplicate: bool = False
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "type": "RATING_UPDATE",
            "match_id": self.match_id,
            "sport": self.sport,
            "clock_minute": self._current_clock_minute,
            "leverage": round(self._current_leverage, 4),
            "players": {
                pid: self._serialize_player(self._players[pid])
                for pid in player_ids
                if pid in self._players
            },
        }
        if duplicate:
            payload["duplicate"] = True
        return payload

    def _replay_from_log(self) -> set[str]:
        pre_state = {
            pid: (
                p.rating,
                p.z_score,
                p.cum_impact,
                p.team_net_on,
                p.minutes_played,
                p.is_on_pitch,
                p.event_count,
                tuple(p.top_positive),
                tuple(p.top_negative),
            )
            for pid, p in self._players.items()
        }

        self._reset_to_kickoff()

        insertion_order = self._insertion_order
        sortable = [
            (ev.clock_minute, insertion_order[ev.event_id], ev)
            for ev in self._event_log.values()
        ]
        sortable.sort()

        players = self._players
        on_pitch_states = self._on_pitch_states
        fast_events = self._fast_events
        has_xt_grid = self._has_xt_grid
        t_reg = self._t_reg
        sigma_margin = self._sigma_margin
        epsilon = self._epsilon
        baseline_delta_wp = self._baseline_delta_wp
        lev_min = self._leverage_min
        lev_max = self._leverage_max
        lambda_err = self._lambda_err
        home_tid = self.home_team_id
        away_tid = self.away_team_id
        exp = math.exp
        sqrt = math.sqrt

        pos_buf: dict[str, list[tuple[tuple[float, float, str], str, float, str, str, float]]] = {}
        neg_buf: dict[str, list[tuple[tuple[float, float, str], str, float, str, str, float]]] = {}
        home_on = on_pitch_states.get(home_tid)
        away_on = on_pitch_states.get(away_tid)
        home_coh = 0.0
        away_coh = 0.0

        cur_clock = 0.0
        cur_lev = self._current_leverage

        def _flush_cohesion() -> None:
            nonlocal home_coh, away_coh
            if home_coh != 0.0 and home_on is not None:
                for st in home_on.values():
                    st.team_net_on += home_coh
                home_coh = 0.0
            if away_coh != 0.0 and away_on is not None:
                for st in away_on.values():
                    st.team_net_on += away_coh
                away_coh = 0.0

        def _buf_push(
            buf: dict[str, list[tuple[tuple[float, float, str], str, float, str, str, float]]],
            pid: str,
            first_key: float,
            eid: str,
            cmin: float,
            et: str,
            lbl: str,
            imp: float,
        ) -> None:
            lst = buf.get(pid)
            if lst is None:
                buf[pid] = [((first_key, cmin, eid), eid, cmin, et, lbl, imp)]
                return
            n = len(lst)
            if n == 3:
                w2_key = lst[2][0]
                if first_key > w2_key[0]:
                    return
                key = (first_key, cmin, eid)
                if key >= w2_key:
                    return
                entry = (key, eid, cmin, et, lbl, imp)
                if key < lst[0][0]:
                    lst[2], lst[1], lst[0] = lst[1], lst[0], entry
                elif key < lst[1][0]:
                    lst[2], lst[1] = lst[1], entry
                else:
                    lst[2] = entry
            elif n == 1:
                key = (first_key, cmin, eid)
                entry = (key, eid, cmin, et, lbl, imp)
                if key < lst[0][0]:
                    lst.insert(0, entry)
                else:
                    lst.append(entry)
            else:
                key = (first_key, cmin, eid)
                entry = (key, eid, cmin, et, lbl, imp)
                if key < lst[0][0]:
                    lst.insert(0, entry)
                elif key < lst[1][0]:
                    lst.insert(1, entry)
                else:
                    lst.append(entry)

        for _, _, ev in sortable:
            clock_min = ev.clock_minute
            if clock_min > cur_clock:
                cur_clock = clock_min

            tau = 1.0 - (clock_min / t_reg) if (t_reg > 0.0 and clock_min < t_reg) else 0.0
            denom = sigma_margin * sqrt(tau + epsilon)
            if denom <= 0.0:
                delta_wp = 0.0
            else:
                abs_m = abs(ev.score_home - ev.score_away)
                ep = -(abs_m + 1.0) / denom
                if ep < -500.0:
                    ep = -500.0
                elif ep > 500.0:
                    ep = 500.0
                em = -(abs_m - 1.0) / denom
                if em < -500.0:
                    em = -500.0
                elif em > 500.0:
                    em = 500.0
                delta_wp = (1.0 / (1.0 + exp(ep)) - 1.0 / (1.0 + exp(em))) * 0.5
            lev = delta_wp / baseline_delta_wp if baseline_delta_wp > 0.0 else 1.0
            if lev < lev_min:
                lev = lev_min
            elif lev > lev_max:
                lev = lev_max
            cur_lev = lev

            etype = ev.event_type
            if etype == "clock_tick":
                continue

            p_id = ev.primary_player_id
            s_id = ev.secondary_player_id

            if etype == "sub_in":
                _flush_cohesion()
                if p_id and p_id in players:
                    self._sub_in_player(p_id, clock_min)
                if s_id and s_id in players:
                    self._sub_out_player(s_id, clock_min)
                continue

            if etype == "sub_out":
                _flush_cohesion()
                if p_id and p_id in players:
                    self._sub_out_player(p_id, clock_min)
                continue

            spec = fast_events.get(etype)
            if (
                spec is not None
                and ev.xg is None
                and ev.shot_ep is None
                and (not has_xt_grid or ev.x_start is None)
            ):
                primary_dv, spec_sec_dv, is_unforced_error, affects_cohesion, cohesion_val, default_label = spec
                secondary_dv = spec_sec_dv if s_id else 0.0
                in_events_table = True
            else:
                primary_dv, secondary_dv, is_unforced_error, cohesion_val = (
                    compute_event_delta_v(ev, self.profile)
                )
                affects_cohesion = (
                    spec[3] if spec is not None else False
                ) or (cohesion_val != 0.0)
                in_events_table = spec is not None
                default_label = (
                    spec[5]
                    if spec is not None
                    else etype.replace("_", " ").capitalize()
                )

            if p_id and p_id in players:
                p_state = players[p_id]
                p_impact = (
                    lambda_err * lev * primary_dv
                    if (primary_dv < 0.0 and is_unforced_error)
                    else lev * primary_dv
                )
                p_state.cum_impact += p_impact
                if in_events_table or p_impact != 0.0:
                    p_state.event_count += 1
                if p_impact > 0.0:
                    lst = pos_buf.get(p_id)
                    if lst is None or len(lst) < 3 or -p_impact <= lst[2][0][0]:
                        _buf_push(
                            pos_buf,
                            p_id,
                            -p_impact,
                            ev.event_id,
                            clock_min,
                            etype,
                            ev.label or default_label,
                            p_impact,
                        )
                elif p_impact < 0.0:
                    lst = neg_buf.get(p_id)
                    if lst is None or len(lst) < 3 or p_impact <= lst[2][0][0]:
                        _buf_push(
                            neg_buf,
                            p_id,
                            p_impact,
                            ev.event_id,
                            clock_min,
                            etype,
                            ev.label or default_label,
                            p_impact,
                        )

            if s_id and s_id in players:
                s_impact = lev * secondary_dv
                if s_impact != 0.0:
                    s_state = players[s_id]
                    s_state.cum_impact += s_impact
                    s_state.event_count += 1
                    if s_impact > 0.0:
                        lst = pos_buf.get(s_id)
                        if lst is None or len(lst) < 3 or -s_impact <= lst[2][0][0]:
                            _buf_push(
                                pos_buf,
                                s_id,
                                -s_impact,
                                ev.event_id,
                                clock_min,
                                etype,
                                ev.label or default_label,
                                s_impact,
                            )
                    else:
                        lst = neg_buf.get(s_id)
                        if lst is None or len(lst) < 3 or s_impact <= lst[2][0][0]:
                            _buf_push(
                                neg_buf,
                                s_id,
                                s_impact,
                                ev.event_id,
                                clock_min,
                                etype,
                                ev.label or default_label,
                                s_impact,
                            )

            if etype == "red_card" and p_id and p_id in players:
                _flush_cohesion()
                self._sub_out_player(p_id, clock_min)

            if affects_cohesion and cohesion_val != 0.0:
                acting_team = (
                    ev.team_id
                    if ev.team_id in on_pitch_states
                    else (home_tid if ev.is_home_team else away_tid)
                )
                team_delta = lev * cohesion_val
                if len(on_pitch_states) == 2 and (acting_team == home_tid or acting_team == away_tid):
                    if acting_team == home_tid:
                        home_coh += team_delta
                        away_coh -= team_delta
                    else:
                        away_coh += team_delta
                        home_coh -= team_delta
                else:
                    _flush_cohesion()
                    for tid, state_map in on_pitch_states.items():
                        delta = team_delta if tid == acting_team else -team_delta
                        for st in state_map.values():
                            st.team_net_on += delta

        _flush_cohesion()

        self._current_clock_minute = cur_clock
        self._last_clock_minute = cur_clock
        self._current_leverage = cur_lev

        for pid, lst in pos_buf.items():
            players[pid].top_positive = [
                ImpactAttribution(eid, cmin, et, lbl, imp)
                for _, eid, cmin, et, lbl, imp in lst
            ]
        for pid, lst in neg_buf.items():
            players[pid].top_negative = [
                ImpactAttribution(eid, cmin, et, lbl, imp)
                for _, eid, cmin, et, lbl, imp in lst
            ]

        self._recalculate_all(cur_clock)

        modified: set[str] = set()
        for pid, p in self._players.items():
            old = pre_state[pid]
            p.prev_rating = old[0]
            curr = (
                p.rating,
                p.z_score,
                p.cum_impact,
                p.team_net_on,
                p.minutes_played,
                p.is_on_pitch,
                p.event_count,
                tuple(p.top_positive),
                tuple(p.top_negative),
            )
            if curr != old:
                modified.add(pid)
        return modified

    def process_event(self, event: NormalizedEvent) -> dict[str, Any]:
        """Process an incoming NormalizedEvent and return a RATING_UPDATE delta payload."""
        if event.action == "add":
            if event.event_id in self._event_log:
                return self._build_update_payload(set(), duplicate=True)

            is_out_of_order = (
                len(self._event_log) > 0
                and event.clock_minute < self._last_clock_minute
            )
            self._seq_counter += 1
            self._event_log[event.event_id] = event
            self._insertion_order[event.event_id] = self._seq_counter

            if is_out_of_order:
                modified = self._replay_from_log()
                return self._build_update_payload(modified)

            affected = self._apply_event_state(event)
            for pid in affected:
                state = self._players[pid]
                old_rating = state.rating
                self._recalculate_player(state, self._current_clock_minute)
                state.prev_rating = old_rating
            return self._build_update_payload(affected)

        if event.action == "update":
            if event.event_id not in self._insertion_order:
                self._seq_counter += 1
                self._insertion_order[event.event_id] = self._seq_counter
            self._event_log[event.event_id] = event
            modified = self._replay_from_log()
            return self._build_update_payload(modified)

        if event.action == "delete":
            existed = event.event_id in self._event_log
            self._event_log.pop(event.event_id, None)
            self._insertion_order.pop(event.event_id, None)
            if not existed:
                return self._build_update_payload(set())
            modified = self._replay_from_log()
            return self._build_update_payload(modified)

        raise ValueError(f"Unsupported event action: {event.action!r}")

    def finalize(self, end_minute: Optional[float] = None) -> dict[str, Any]:
        """Freeze active minutes at full-time and return the final RATING_SNAPSHOT."""
        final_clock = (
            float(end_minute)
            if end_minute is not None
            else self._current_clock_minute
        )
        if final_clock > self._current_clock_minute:
            self._current_clock_minute = final_clock
        self._last_clock_minute = max(self._last_clock_minute, self._current_clock_minute)

        for state in self._players.values():
            if state.is_on_pitch and state.last_sub_in_minute is not None:
                state.minutes_played += max(
                    0.0, self._current_clock_minute - state.last_sub_in_minute
                )
                state.last_sub_in_minute = self._current_clock_minute
            old_rating = state.rating
            self._recalculate_player(state, self._current_clock_minute)
            state.prev_rating = old_rating

        return self.get_snapshot()

    def get_snapshot(self) -> dict[str, Any]:
        """Return full RATING_SNAPSHOT payload for all players in the match."""
        self._recalculate_all(self._current_clock_minute)
        return {
            "type": "RATING_SNAPSHOT",
            "match_id": self.match_id,
            "sport": self.sport,
            "clock_minute": self._current_clock_minute,
            "leverage": round(self._current_leverage, 4),
            "players": {
                pid: self._serialize_player(state)
                for pid, state in self._players.items()
            },
        }
