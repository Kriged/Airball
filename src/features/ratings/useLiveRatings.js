import { useState, useEffect, useRef, useCallback } from 'react';
import { mergeRatingSnapshot } from './ratingUtils.js';

const DELTA_PULSE_MS = 3000;
const DEFAULT_POLL_INTERVAL_MS = 15000;

function isDocumentVisible() {
  return typeof document === 'undefined' || document.visibilityState !== 'hidden';
}

function roundOneDecimal(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 10) / 10;
}

/**
 * Live CIR rating state hook.
 * Hydrates initial ratings from REST snapshot, polls while live & tab visible,
 * accepts WebSocket/SSE delta updates via `applyDelta`, and tracks 3-second
 * `lastDeltas` pulse indicators per player.
 *
 * @param {string|number|null|undefined} matchId
 * @param {object} [options]
 * @param {string} [options.sport='nba']
 * @param {boolean} [options.isLive=false]
 * @param {boolean} [options.enabled=true]
 * @param {number} [options.pollIntervalMs=15000]
 * @param {Record<string, object>|null} [options.initialPlayers=null]
 */
export function useLiveRatings(
  matchId,
  {
    sport = 'nba',
    isLive = false,
    enabled = true,
    pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
    initialPlayers = null,
  } = {},
) {
  const [ratingsState, setRatingsState] = useState(() => ({
    matchId: matchId ?? null,
    map: initialPlayers && typeof initialPlayers === 'object' ? { ...initialPlayers } : {},
  }));
  const [metaState, setMetaState] = useState(() => ({
    matchId: matchId ?? null,
    meta: null,
  }));
  const [deltasState, setDeltasState] = useState(() => ({
    matchId: matchId ?? null,
    deltas: {},
  }));
  const [loadingState, setLoadingState] = useState(() => ({
    matchId: matchId ?? null,
    loading: Boolean(enabled && matchId && !initialPlayers),
  }));
  const [errorState, setErrorState] = useState(() => ({
    matchId: matchId ?? null,
    error: null,
  }));
  const [isVisible, setIsVisible] = useState(isDocumentVisible);

  const mountedRef = useRef(true);
  const currentMatchIdRef = useRef(matchId ?? null);
  const ratingsRef = useRef(
    initialPlayers && typeof initialPlayers === 'object' ? { ...initialPlayers } : {},
  );
  const deltaTimersRef = useRef(new Map());
  const abortControllerRef = useRef(null);

  const clearAllDeltaTimers = useCallback(() => {
    deltaTimersRef.current.forEach((timerId) => clearTimeout(timerId));
    deltaTimersRef.current.clear();
  }, []);

  // Keep refs synchronized with latest matchId & clear stale timers/aborts on match change or unmount
  useEffect(() => {
    mountedRef.current = true;
    const normalizedId = matchId ?? null;
    if (currentMatchIdRef.current !== normalizedId) {
      currentMatchIdRef.current = normalizedId;
      ratingsRef.current =
        initialPlayers && typeof initialPlayers === 'object' ? { ...initialPlayers } : {};
      clearAllDeltaTimers();
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    }

    return () => {
      mountedRef.current = false;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      clearAllDeltaTimers();
    };
  }, [matchId, initialPlayers, clearAllDeltaTimers]);

  // Listen for browser tab visibility changes
  useEffect(() => {
    const handleVisibilityChange = () => {
      setIsVisible(isDocumentVisible());
    };
    document?.addEventListener?.('visibilitychange', handleVisibilityChange);
    return () => {
      document?.removeEventListener?.('visibilitychange', handleVisibilityChange);
    };
  }, []);

  const scheduleDeltaPulse = useCallback((targetMatchId, playerId, deltaVal) => {
    const rounded = roundOneDecimal(deltaVal);
    if (!Number.isFinite(rounded) || rounded === 0) return;

    const existingTimer = deltaTimersRef.current.get(playerId);
    if (existingTimer) {
      clearTimeout(existingTimer);
    }

    setDeltasState((prev) => {
      const baseDeltas = prev.matchId === targetMatchId ? prev.deltas : {};
      if (baseDeltas[playerId] === rounded && prev.matchId === targetMatchId) {
        return prev;
      }
      return {
        matchId: targetMatchId,
        deltas: { ...baseDeltas, [playerId]: rounded },
      };
    });

    const timerId = setTimeout(() => {
      deltaTimersRef.current.delete(playerId);
      if (!mountedRef.current || currentMatchIdRef.current !== targetMatchId) return;
      setDeltasState((prev) => {
        if (prev.matchId !== targetMatchId || !(playerId in prev.deltas)) {
          return prev;
        }
        const nextDeltas = { ...prev.deltas };
        delete nextDeltas[playerId];
        return { matchId: targetMatchId, deltas: nextDeltas };
      });
    }, DELTA_PULSE_MS);

    deltaTimersRef.current.set(playerId, timerId);
  }, []);

  const applyDelta = useCallback(
    (payload, options = {}) => {
      if (!payload || typeof payload !== 'object') return;
      const targetMatchId = currentMatchIdRef.current;

      if (
        payload.match_id != null &&
        targetMatchId != null &&
        String(payload.match_id) !== String(targetMatchId)
      ) {
        return;
      }

      const incomingPlayers = payload.players;
      if (!incomingPlayers || typeof incomingPlayers !== 'object') return;

      const prevMap = ratingsRef.current || {};
      const isSnapshot = payload.type === 'RATING_SNAPSHOT' && !options.forcePulse;
      const hasExisting = Object.keys(prevMap).length > 0;

      const nextMap = mergeRatingSnapshot(prevMap, payload);
      ratingsRef.current = nextMap;

      setRatingsState({
        matchId: targetMatchId,
        map: nextMap,
      });

      if (
        payload.match_id != null ||
        payload.clock_minute != null ||
        payload.leverage != null ||
        payload.type != null
      ) {
        setMetaState((prev) => {
          const baseMeta = prev.matchId === targetMatchId && prev.meta ? prev.meta : {};
          return {
            matchId: targetMatchId,
            meta: {
              ...baseMeta,
              ...(payload.match_id != null ? { match_id: payload.match_id } : {}),
              ...(payload.clock_minute != null ? { clock_minute: payload.clock_minute } : {}),
              ...(payload.leverage != null ? { leverage: payload.leverage } : {}),
              ...(payload.type != null ? { type: payload.type } : {}),
            },
          };
        });
      }

      for (const [playerId, incoming] of Object.entries(incomingPlayers)) {
        if (!incoming || typeof incoming !== 'object') continue;
        if (incoming.has_participated === false || incoming.hasParticipated === false) continue;

        const prevPlayer = prevMap[playerId];
        let deltaVal = null;

        if (!isSnapshot && incoming.delta != null && Number.isFinite(Number(incoming.delta))) {
          const explicit = roundOneDecimal(incoming.delta);
          if (explicit !== 0) {
            deltaVal = explicit;
          }
        }

        if (
          deltaVal === null &&
          hasExisting &&
          prevPlayer &&
          prevPlayer.has_participated !== false &&
          prevPlayer.hasParticipated !== false &&
          prevPlayer.rating != null &&
          incoming.rating != null
        ) {
          const diff = roundOneDecimal(Number(incoming.rating) - Number(prevPlayer.rating));
          if (diff !== 0) {
            deltaVal = diff;
          }
        }

        if (deltaVal !== null && deltaVal !== 0) {
          scheduleDeltaPulse(targetMatchId, playerId, deltaVal);
        }
      }
    },
    [scheduleDeltaPulse],
  );

  const fetchSnapshot = useCallback(
    async ({ silent = false } = {}) => {
      const targetMatchId = currentMatchIdRef.current;
      if (!targetMatchId) return null;

      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      if (!silent) {
        setLoadingState({ matchId: targetMatchId, loading: true });
      }

      const url = `/api/matches/${encodeURIComponent(String(targetMatchId))}/ratings?sport=${encodeURIComponent(String(sport || 'nba'))}`;

      try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response || typeof response.ok !== 'boolean') {
          return null;
        }
        if (!response.ok) {
          throw new Error(`Failed to fetch ratings (${response.status})`);
        }
        const data = await response.json();

        if (!mountedRef.current || currentMatchIdRef.current !== targetMatchId) {
          return null;
        }

        applyDelta(data);
        setErrorState({ matchId: targetMatchId, error: null });
        return data;
      } catch (err) {
        if (err?.name === 'AbortError') {
          return null;
        }
        if (!mountedRef.current || currentMatchIdRef.current !== targetMatchId) {
          return null;
        }
        setErrorState({
          matchId: targetMatchId,
          error: err instanceof Error ? err : new Error(String(err)),
        });
        return null;
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        if (mountedRef.current && currentMatchIdRef.current === targetMatchId) {
          setLoadingState({ matchId: targetMatchId, loading: false });
        }
      }
    },
    [sport, applyDelta],
  );

  // Initial snapshot fetch on mount / matchId / enabled change
  useEffect(() => {
    if (!enabled || !matchId) return undefined;

    const initialTimer = setTimeout(() => {
      if (!mountedRef.current || currentMatchIdRef.current !== matchId) return;
      const hasSeededData = Object.keys(ratingsRef.current || {}).length > 0;
      void fetchSnapshot({ silent: hasSeededData });
    }, 0);

    return () => {
      clearTimeout(initialTimer);
    };
  }, [matchId, enabled, fetchSnapshot]);

  // Live polling loop (paused when tab is hidden or match is not live)
  useEffect(() => {
    if (!enabled || !matchId || !isLive || !isVisible) return undefined;

    const safeInterval = Math.max(1000, Number(pollIntervalMs) || DEFAULT_POLL_INTERVAL_MS);
    const intervalId = setInterval(() => {
      if (!isDocumentVisible()) return;
      void fetchSnapshot({ silent: true });
    }, safeInterval);

    return () => {
      clearInterval(intervalId);
    };
  }, [matchId, enabled, isLive, isVisible, pollIntervalMs, fetchSnapshot]);

  const normalizedMatchId = matchId ?? null;
  const ratings =
    ratingsState.matchId === normalizedMatchId
      ? ratingsState.map
      : initialPlayers && typeof initialPlayers === 'object'
        ? initialPlayers
        : {};
  const matchMeta = metaState.matchId === normalizedMatchId ? metaState.meta : null;
  const lastDeltas = deltasState.matchId === normalizedMatchId ? deltasState.deltas : {};
  const loading =
    loadingState.matchId === normalizedMatchId
      ? loadingState.loading
      : Boolean(enabled && normalizedMatchId && !initialPlayers);
  const error = errorState.matchId === normalizedMatchId ? errorState.error : null;

  return {
    ratings,
    matchMeta,
    loading,
    error,
    lastDeltas,
    applyDelta,
    refetch: fetchSnapshot,
  };
}

export default useLiveRatings;
