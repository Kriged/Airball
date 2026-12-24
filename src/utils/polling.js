/**
 * useSportPolling
 * Reactive polling hook that adjusts fetch interval based on whether a game
 * is currently live.  Designed to be used anywhere the app fetches
 * time-sensitive sport data (scores, events).
 *
 * Usage:
 *   const { data, loading, error } = useSportPolling(
 *     () => fetch('/api/nba/games/today').then(r => r.json()),
 *     { sport: 'nba', isLive: games.some(g => g.status === 'LIVE') }
 *   );
 */

import { useState, useEffect, useRef, useCallback } from 'react';

// Per-sport polling intervals in milliseconds
export const POLL_INTERVALS = {
  nba: { live: 15000, retry: 45000, idle: 900000 },
  nfl: { live: 20000, retry: 45000, idle: 900000 },
  football: { live: 15000, retry: 45000, idle: 300000 },
  ufc: { live: 10000, retry: 30000, idle: 300000 }, // UFC rounds are short
};

/** Fallback intervals when sport is not recognised */
const DEFAULT_INTERVALS = { live: 20000, retry: 45000, idle: 60000 };

function documentIsVisible() {
  return typeof document === 'undefined' || document.visibilityState !== 'hidden';
}

function extractPollItems(result) {
  if (Array.isArray(result)) return result;
  if (Array.isArray(result?.games)) return result.games;
  if (Array.isArray(result?.events)) return result.events;
  if (Array.isArray(result?.data)) return result.data;
  if (result?.data && typeof result.data === 'object') {
    const current = Array.isArray(result.data.currentGames) ? result.data.currentGames : null;
    const upcoming = Array.isArray(result.data.upcomingGames) ? result.data.upcomingGames : null;
    if (current || upcoming) {
      return [...(current || []), ...(upcoming || [])];
    }
    const live = Array.isArray(result.data.live) ? result.data.live : null;
    const recent = Array.isArray(result.data.recent) ? result.data.recent : null;
    if (live || recent) {
      return [...(live || []), ...(recent || [])];
    }
    const nestedCurrent = Array.isArray(result.data.current) ? result.data.current : null;
    const nestedUpcoming = Array.isArray(result.data.upcoming) ? result.data.upcoming : null;
    if (nestedCurrent || nestedUpcoming) {
      return [...(nestedCurrent || []), ...(nestedUpcoming || [])];
    }
  }
  const current = Array.isArray(result?.currentGames) ? result.currentGames : null;
  const upcoming = Array.isArray(result?.upcomingGames) ? result.upcomingGames : null;
  if (current || upcoming) {
    return [...(current || []), ...(upcoming || [])];
  }
  const live = Array.isArray(result?.live) ? result.live : null;
  const recent = Array.isArray(result?.recent) ? result.recent : null;
  if (live || recent) {
    return [...(live || []), ...(recent || [])];
  }
  return [];
}

function containsLiveGame(result) {
  const games = extractPollItems(result);
  if (!Array.isArray(games)) return false;
  return games.some((game) => {
    const status = String(game?.status || game?.state || '').toUpperCase();
    return ['LIVE', 'IN_PROGRESS', 'IN PROGRESS', 'HALFTIME', 'HT'].includes(status);
  });
}

function isEmptyResult(result) {
  const games = extractPollItems(result);
  return Array.isArray(games) && games.length === 0;
}

/**
 * @param {() => Promise<any>} fetchFn  - async function that returns the data
 * @param {object} options
 * @param {string}  options.sport       - 'nba' | 'nfl' | 'football' | 'ufc'
 * @param {boolean} [options.isLive]    - true when a game is currently live
 * @param {boolean} [options.disabled]  - set true to pause polling entirely
 * @param {(data: any) => void} [options.onData] - optional callback fired with each
 *   successful response. When provided, the hook's internal `data` state is NOT
 *   updated — callers can manage their own state instead.
 * @returns {{ data: any, loading: boolean, error: Error|null, refetch: () => void }}
 */
export function useSportPolling(fetchFn, {
  sport,
  isLive = false,
  disabled = false,
  retryOnEmpty = false,
  delaySeconds = 0,
  onData,
} = {}) {
  const [data, setData]       = useState(null);
  const [loading, setLoading] = useState(() => !disabled);
  const [error, setError]     = useState(null);
  const [visible, setVisible] = useState(documentIsVisible);
  const [detectedLive, setDetectedLive] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const mountedRef             = useRef(true);
  const intervalRef            = useRef(null);
  const delayTimersRef         = useRef(new Set());
  const hasDeliveredInitial    = useRef(false);
  const hasInitialFetchedRef   = useRef(false);
  const lastExecuteRef         = useRef(null);
  const onDataRef              = useRef(onData);
  useEffect(() => {
    onDataRef.current = onData;
  }, [onData]);

  const intervals = POLL_INTERVALS[sport?.toLowerCase()] || DEFAULT_INTERVALS;
  const interval  = (isLive || detectedLive)
    ? intervals.live
    : (retrying ? intervals.retry : intervals.idle);

  const execute = useCallback(async () => {
    if (!documentIsVisible()) return;
    try {
      const result = await fetchFn();
      if (!mountedRef.current) return;
      setDetectedLive(containsLiveGame(result));
      setRetrying(retryOnEmpty && isEmptyResult(result));

      const deliver = () => {
        if (!mountedRef.current) return;
        if (onDataRef.current) {
          onDataRef.current(result);
        } else {
          setData(result);
        }
      };

      const delayMs = Math.max(0, parseInt(delaySeconds, 10) || 0) * 1000;
      // When stream sync delay is active, delay live updates on subsequent polls
      // without cancelling earlier in-flight timers (which would starve updates when delayMs >= interval).
      if (delayMs > 0 && hasDeliveredInitial.current && containsLiveGame(result)) {
        const timerId = setTimeout(() => {
          delayTimersRef.current.delete(timerId);
          deliver();
        }, delayMs);
        delayTimersRef.current.add(timerId);
      } else {
        hasDeliveredInitial.current = true;
        deliver();
      }
      setError(null);
    } catch (err) {
      if (!mountedRef.current) return;
      setRetrying(retryOnEmpty);
      setError(err);
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [fetchFn, retryOnEmpty, delaySeconds]);

  useEffect(() => {
    const updateVisibility = () => setVisible(documentIsVisible());
    document?.addEventListener?.('visibilitychange', updateVisibility);
    return () => document?.removeEventListener?.('visibilitychange', updateVisibility);
  }, []);

  // Re-schedule whenever interval or disabled flag changes without double-fetching
  // when interval updates dynamically (e.g., detectedLive/retrying flips after initial response).
  useEffect(() => {
    mountedRef.current = true;

    if (disabled || !visible) {
      hasInitialFetchedRef.current = false;
      return;
    }

    let initialFetchTimer = null;
    let initialPending = false;
    if (!hasInitialFetchedRef.current || lastExecuteRef.current !== execute) {
      lastExecuteRef.current = execute;
      initialPending = true;
      initialFetchTimer = setTimeout(() => {
        initialPending = false;
        hasInitialFetchedRef.current = true;
        execute();
      }, 0);
    }

    intervalRef.current = setInterval(execute, interval);

    return () => {
      if (initialFetchTimer) clearTimeout(initialFetchTimer);
      if (initialPending) {
        hasInitialFetchedRef.current = false;
      }
      clearInterval(intervalRef.current);
    };
  }, [execute, interval, disabled, visible]);

  // Cleanup on unmount
  useEffect(() => {
    const timers = delayTimersRef.current;
    return () => {
      mountedRef.current = false;
      clearInterval(intervalRef.current);
      timers.forEach((id) => clearTimeout(id));
      timers.clear();
    };
  }, []);

  return { data, loading, error, refetch: execute };
}

export default useSportPolling;
