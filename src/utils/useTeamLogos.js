/**
 * useTeamLogos
 * Fetches the full team logo map for a sport once per browser session.
 * Stores the result in sessionStorage so it survives page navigation
 * but is refetched on a new tab/session.
 *
 * Usage:
 *   const logos = useTeamLogos('nba');
 *   // logos === { LAL: 'https://...', BOS: 'https://...', ... }
 *   <img src={logos[game.homeAbbr]} alt={game.home} />
 */

import { useState, useEffect } from 'react';
import { cachedFetch } from './cache';

const SESSION_KEY_PREFIX = 'sport_logos_';

function readStoredLogos(sessionKey) {
  try {
    const stored = sessionStorage.getItem(sessionKey);
    return stored ? JSON.parse(stored) : {};
  } catch {
    return {};
  }
}

/**
 * @param {'nba' | 'nfl'} sport
 * @returns {Record<string, string>} map of abbreviation -> logo URL
 */
export function useTeamLogos(sport) {
  const sessionKey = `${SESSION_KEY_PREFIX}${sport}`;

  const [logoState, setLogoState] = useState(() => ({
    sport,
    data: sport && ['nba', 'nfl'].includes(sport) ? readStoredLogos(sessionKey) : {},
  }));

  const currentLogos = (!sport || !['nba', 'nfl'].includes(sport))
    ? {}
    : (logoState.sport === sport ? logoState.data : readStoredLogos(sessionKey));

  useEffect(() => {
    if (!sport || !['nba', 'nfl'].includes(sport)) return;

    // If already hydrated from sessionStorage, skip the fetch
    if (Object.keys(readStoredLogos(sessionKey)).length > 0) return;

    let cancelled = false;
    cachedFetch(`/api/${sport}/teams/logos`)
      .then(data => {
        if (cancelled) return;
        if (data && typeof data === 'object') {
          setLogoState({ sport, data });
          try {
            sessionStorage.setItem(sessionKey, JSON.stringify(data));
          } catch {
            // sessionStorage might be full — silently skip
          }
        }
      })
      .catch(err => {
        if (!cancelled) console.warn(`[useTeamLogos] Failed to fetch ${sport} logos:`, err);
      });

    return () => { cancelled = true; };
  }, [sport, sessionKey]);

  return currentLogos;
}

export default useTeamLogos;
