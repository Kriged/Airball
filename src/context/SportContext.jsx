import { createContext, useEffect, useMemo } from 'react';
import { useParams, useLocation } from 'react-router-dom';
import { getSportConfig, DEFAULT_SPORT } from '../utils/sportConfig';

const SportContext = createContext(null);

/**
 * Single switch to toggle between per-sport palettes ('sport') and the
 * original pure black monochrome look ('mono').
 */
export const DEFAULT_THEME_MODE = 'sport';

/**
 * Provides the active sport config based on URL params.
 * Reads `:sport` from the URL (e.g., /nfl/games → sport = 'nfl').
 * Falls back to detecting sport from pathname prefix, then defaults to NBA.
 * Also syncs `data-theme` and `data-sport` onto `<html>` for CSS theming.
 */
export function SportProvider({ children }) {
  const params = useParams();
  const location = useLocation();

  const sportSlug = useMemo(() => {
    // First check URL params (from nested routes like /:sport/games)
    if (params.sport) return params.sport.toLowerCase();

    // Fallback: detect from pathname prefix
    const segments = location.pathname.split('/').filter(Boolean);
    if (segments[0] && ['nba', 'nfl', 'football', 'ufc'].includes(segments[0].toLowerCase())) {
      return segments[0].toLowerCase();
    }

    return DEFAULT_SPORT;
  }, [params.sport, location.pathname]);

  const config = useMemo(() => getSportConfig(sportSlug), [sportSlug]);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = DEFAULT_THEME_MODE;
    root.dataset.sport = sportSlug;
    return () => {
      delete root.dataset.sport;
    };
  }, [sportSlug]);

  const value = useMemo(() => ({
    sport: sportSlug,
    config,
    themeMode: DEFAULT_THEME_MODE,
  }), [sportSlug, config]);

  return (
    <SportContext.Provider value={value}>
      {children}
    </SportContext.Provider>
  );
}

export default SportContext;
