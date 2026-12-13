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

const SESSION_KEY_PREFIX = 'sport_logos_v2_';

const NBA_TEAM_ABBRS = [
  'ATL', 'BOS', 'BKN', 'CHA', 'CHI', 'CLE', 'DAL', 'DEN', 'DET', 'GSW',
  'HOU', 'IND', 'LAC', 'LAL', 'MEM', 'MIA', 'MIL', 'MIN', 'NOP', 'NYK',
  'OKC', 'ORL', 'PHI', 'PHX', 'POR', 'SAC', 'SAS', 'TOR', 'UTA', 'WAS',
];

const NBA_ESPN_OVERRIDES = {
  NYK: 'ny',
  WAS: 'wsh',
  SAS: 'sa',
  GSW: 'gs',
  UTA: 'utah',
  NOP: 'no',
};

const NFL_TEAM_ABBRS = [
  'ARI', 'ATL', 'BAL', 'BUF', 'CAR', 'CHI', 'CIN', 'CLE', 'DAL', 'DEN',
  'DET', 'GB', 'HOU', 'IND', 'JAX', 'KC', 'LV', 'LAC', 'LAR', 'MIA',
  'MIN', 'NE', 'NO', 'NYG', 'NYJ', 'PHI', 'PIT', 'SF', 'SEA', 'TB',
  'TEN', 'WSH', 'WAS',
];

const NFL_ESPN_OVERRIDES = {
  WAS: 'wsh',
};

function buildInstantLogos(abbrs, league, overrides) {
  const logos = {};
  for (const abbr of abbrs) {
    const espnAbbr = overrides[abbr] || abbr.toLowerCase();
    logos[abbr] = `https://a.espncdn.com/combiner/i?img=/i/teamlogos/${league}/500/scoreboard/${espnAbbr}.png&w=96&h=96`;
  }
  return logos;
}

export const INSTANT_NBA_LOGOS = buildInstantLogos(NBA_TEAM_ABBRS, 'nba', NBA_ESPN_OVERRIDES);
export const INSTANT_NFL_LOGOS = buildInstantLogos(NFL_TEAM_ABBRS, 'nfl', NFL_ESPN_OVERRIDES);

const INSTANT_LOGOS_BY_SPORT = {
  nba: INSTANT_NBA_LOGOS,
  nfl: INSTANT_NFL_LOGOS,
};

/**
 * Rewrite full-resolution ESPN teamlogo URLs to ESPN's sized edge CDN combiner.
 * @param {string | null | undefined} url
 * @param {number} [size=96]
 * @returns {string | null | undefined}
 */
export function optimizeLogoUrl(url, size = 96) {
  if (!url || typeof url !== 'string') return url;
  if (url.includes('/combiner/i')) return url;
  const match = url.match(/^https?:\/\/a\.espncdn\.com(\/i\/teamlogos\/.+)$/i);
  if (!match) return url;
  return `https://a.espncdn.com/combiner/i?img=${match[1]}&w=${size}&h=${size}`;
}

function readStoredLogos(sessionKey) {
  try {
    const stored = sessionStorage.getItem(sessionKey);
    const parsed = stored ? JSON.parse(stored) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function getInitialLogos(sport, sessionKey) {
  const instantMap = INSTANT_LOGOS_BY_SPORT[sport];
  if (!instantMap) return {};
  return { ...instantMap, ...readStoredLogos(sessionKey) };
}

/**
 * @param {'nba' | 'nfl'} sport
 * @returns {Record<string, string>} map of abbreviation -> logo URL
 */
export function useTeamLogos(sport) {
  const isValidSport = Boolean(sport && INSTANT_LOGOS_BY_SPORT[sport]);
  const sessionKey = `${SESSION_KEY_PREFIX}${sport}`;

  const [logoState, setLogoState] = useState(() => ({
    sport,
    data: isValidSport ? getInitialLogos(sport, sessionKey) : {},
  }));

  const currentLogos = !isValidSport
    ? {}
    : (logoState.sport === sport ? logoState.data : getInitialLogos(sport, sessionKey));

  useEffect(() => {
    if (!isValidSport) return;

    // If already hydrated from sessionStorage, skip the fetch
    if (Object.keys(readStoredLogos(sessionKey)).length > 0) return;

    let cancelled = false;
    const instantMap = INSTANT_LOGOS_BY_SPORT[sport];
    cachedFetch(`/api/${sport}/teams/logos`)
      .then(data => {
        if (cancelled) return;
        if (data && typeof data === 'object' && Object.keys(data).length > 0) {
          const merged = { ...instantMap, ...data };
          setLogoState({ sport, data: merged });
          try {
            sessionStorage.setItem(sessionKey, JSON.stringify(merged));
          } catch {
            // sessionStorage might be full — silently skip
          }
        }
      })
      .catch(err => {
        if (!cancelled) console.warn(`[useTeamLogos] Failed to fetch ${sport} logos:`, err);
      });

    return () => { cancelled = true; };
  }, [isValidSport, sport, sessionKey]);

  return currentLogos;
}

export default useTeamLogos;
