import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Link } from 'react-router-dom';
import PageLayout from '../../components/PageLayout';
import LoadingState from '../../components/LoadingState';
import FootballLogo from '../../components/FootballLogo';
import { FootballLeagueBar, FootballDateStrip, FootballCrest } from '../../components/football';
import {
  cachedResponseFetch,
  getCached,
  setCached,
  peekCachedFetch,
  prefetchCachedFetch,
  isFinalStatus,
  LIVE_TTL_MS,
  UPCOMING_TTL_MS,
  FINAL_TTL_MS,
} from '../../utils/cache';
import { parseGameDateTime, getDateInTimezone } from '../../utils/timezone';
import { useTimezone } from '../../context/useTimezone';
import './Football.css';

const ALL_COMPETITIONS = [
  { slug: 'epl', label: 'EPL', shortName: 'EPL', abbr: 'EPL', color: '#408a71' },
  { slug: 'laliga', label: 'La Liga', shortName: 'La Liga', abbr: 'LAL', color: '#e06c4d' },
  { slug: 'seriea', label: 'Serie A', shortName: 'Serie A', abbr: 'SA', color: '#3b82f6' },
  { slug: 'bundesliga', label: 'Bundesliga', shortName: 'Bundesliga', abbr: 'BUN', color: '#d64545' },
  { slug: 'ligue1', label: 'Ligue 1', shortName: 'Ligue 1', abbr: 'L1', color: '#5fa8d3' },
  { slug: 'ucl', label: 'Champions League', shortName: 'UCL', abbr: 'UCL', color: '#38bdf8' },
  { slug: 'uel', label: 'Europa League', shortName: 'UEL', abbr: 'UEL', color: '#fb923c' },
  { slug: 'uecl', label: 'Conference League', shortName: 'UECL', abbr: 'UEC', color: '#408a71' },
];

const STATUS_FILTERS = ['All', 'LIVE', 'UPCOMING', 'FINAL'];
const STATUS_LABELS = {
  All: 'All Games',
  LIVE: 'Live',
  UPCOMING: 'Upcoming',
  FINAL: 'Final',
};

const EUROPE_SLUGS = new Set(['ucl', 'uel', 'uecl']);

const GAMES_CACHE_TTL_MS = 30 * 1000;

function getLeagueCacheKey(leagueSlug) {
  return `football:games:${leagueSlug}`;
}

function normalizeStatusCategory(rawStatus) {
  const s = String(rawStatus || '').trim().toUpperCase();
  if (!s) return 'UPCOMING';
  if (
    s === 'LIVE' ||
    s === 'HT' ||
    s === 'HALF' ||
    s === 'HALFTIME' ||
    s === 'IN_PLAY' ||
    s === 'IN_PROGRESS' ||
    s.startsWith('LIVE') ||
    /^\d+['+]/.test(s)
  ) {
    return 'LIVE';
  }
  if (
    s === 'FINAL' ||
    s === 'FT' ||
    s === 'AET' ||
    s === 'PEN' ||
    s === 'FINISHED' ||
    s === 'COMPLETED'
  ) {
    return 'FINAL';
  }
  return 'UPCOMING';
}

function getGameDateInTz(game, timezone) {
  const parsed = parseGameDateTime(game?.isoDate || game?.kickoff || game?.startTime || game);
  if (parsed) {
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(parsed);
    } catch {
      // Fall through to raw date string
    }
  }
  const rawDate = String(game?.date || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : null;
}

function buildGameDateEntries(gamesList, timezone, todayStr) {
  const countsByDate = new Map();
  for (const g of gamesList || []) {
    const iso = getGameDateInTz(g, timezone);
    if (iso) countsByDate.set(iso, (countsByDate.get(iso) || 0) + 1);
  }

  return Array.from(countsByDate.entries())
    .filter(([, count]) => count > 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([iso, count]) => {
      const [y, m, d] = iso.split('-').map(Number);
      const utcMidday = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
      let weekday = '';
      let shortLabel = iso;
      try {
        weekday = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' }).format(utcMidday);
        shortLabel = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(utcMidday);
      } catch {
        // Fallback to ISO date
      }
      return {
        date: iso,
        weekday,
        shortLabel,
        gameCount: count,
        isToday: iso === todayStr,
        isPast: iso < todayStr,
        isUpcoming: iso > todayStr,
      };
    });
}

function pickDefaultGameDate(dateEntries, todayStr) {
  if (!dateEntries || dateEntries.length === 0) return null;
  const todayEntry = dateEntries.find((d) => d.date === todayStr);
  if (todayEntry) return todayEntry.date;
  const nextUpcoming = dateEntries.find((d) => d.date > todayStr);
  if (nextUpcoming) return nextUpcoming.date;
  return dateEntries[dateEntries.length - 1].date;
}

function formatStatusPill(game, category, formatTime) {
  if (category === 'LIVE') {
    const minute = game.minute ?? game.clock ?? null;
    if (minute !== null && minute !== undefined && String(minute).trim() !== '') {
      const minText = String(minute).trim();
      if (minText.toUpperCase() === 'HT') return 'HT';
      return `LIVE ${minText.endsWith("'") ? minText : `${minText}'`}`;
    }
    const raw = String(game.statusText || game.status || '').trim();
    if (raw && raw.toUpperCase() !== 'LIVE') return raw;
    return 'LIVE';
  }
  if (category === 'FINAL') {
    const raw = String(game.status || '').trim().toUpperCase();
    if (raw === 'AET' || raw === 'PEN') return raw;
    return 'FT';
  }
  const timeInput = game.isoDate || game.kickoff || game.startTime || game;
  const formatted = formatTime(timeInput);
  return formatted || game.time || 'Scheduled';
}

function extractGamesList(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.games)) return payload.games;
  if (Array.isArray(payload?.matches)) return payload.matches;
  if (Array.isArray(payload?.data)) return payload.data;
  return [];
}

function getFootballLeagueTtl(games) {
  if (!Array.isArray(games) || games.length === 0) return LIVE_TTL_MS;
  if (games.some((g) => normalizeStatusCategory(g?.status) === 'LIVE')) return LIVE_TTL_MS;
  if (games.every((g) => normalizeStatusCategory(g?.status) === 'FINAL')) return FINAL_TTL_MS;
  return UPCOMING_TTL_MS;
}

function readInitialLeagueGames(leagueSlug) {
  const cached = getCached(getLeagueCacheKey(leagueSlug), GAMES_CACHE_TTL_MS);
  if (cached && Array.isArray(cached.data)) return cached.data;
  const persisted = peekCachedFetch(`/api/football/games?league=${encodeURIComponent(leagueSlug)}`);
  const list = extractGamesList(persisted);
  return persisted ? list : null;
}

function FootballGames() {
  const {
    timezone,
    timezoneAbbr,
    formatDate,
    formatTime,
    formatDateTime,
  } = useTimezone();

  const todayStr = useMemo(() => getDateInTimezone(0, timezone), [timezone]);

  const [activeLeague, setActiveLeague] = useState('epl');
  const [selectedDate, setSelectedDate] = useState(null);
  const [activeStatus, setActiveStatus] = useState('All');
  const [search, setSearch] = useState('');
  const [retryCount, setRetryCount] = useState(0);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [europeMatchdaysByLeague, setEuropeMatchdaysByLeague] = useState({});
  const [loadingDateKey, setLoadingDateKey] = useState(null);
  const prefetchedGamesRef = useRef(new Set());

  const [gamesByLeague, setGamesByLeague] = useState(() => {
    const initial = readInitialLeagueGames('epl');
    return Array.isArray(initial) ? { epl: initial } : {};
  });
  const gamesByLeagueRef = useRef(gamesByLeague);
  useEffect(() => {
    gamesByLeagueRef.current = gamesByLeague;
  }, [gamesByLeague]);
  const [errorByLeague, setErrorByLeague] = useState({});
  const [loadingLeague, setLoadingLeague] = useState(() => {
    return Array.isArray(readInitialLeagueGames('epl')) ? null : 'epl';
  });

  const prefetchMatch = useCallback((game) => {
    if (!game || !game.id) return;
    const statusCat = normalizeStatusCategory(game.status);
    if (statusCat === 'UPCOMING') return;
    const key = `${game.id}:${statusCat}`;
    if (prefetchedGamesRef.current.has(key)) return;
    prefetchedGamesRef.current.add(key);

    prefetchCachedFetch(`/api/football/games/${encodeURIComponent(game.id)}`, {
      ttlMs: isFinalStatus(game.status) ? FINAL_TTL_MS : LIVE_TTL_MS,
    });
  }, []);

  useEffect(() => {
    const cacheKey = getLeagueCacheKey(activeLeague);
    const cached = getCached(cacheKey, GAMES_CACHE_TTL_MS);
    if (retryCount === 0 && cached && !cached.isStale && Array.isArray(cached.data)) {
      return undefined;
    }

    let isMounted = true;
    const url = `/api/football/games?league=${encodeURIComponent(activeLeague)}`;
    const existingList = gamesByLeagueRef.current[activeLeague];
    const ttlMs = getFootballLeagueTtl(existingList);

    cachedResponseFetch(url, {
      force: retryCount > 0,
      ttlMs,
      swr: retryCount === 0,
      validate: (d) => Array.isArray(d) || Array.isArray(d?.games) || Array.isArray(d?.matches),
      onRevalidate: (fresh) => {
        if (!isMounted) return;
        const freshList = extractGamesList(fresh);
        if (freshList.length > 0) {
          setGamesByLeague((prev) => ({ ...prev, [activeLeague]: freshList }));
          setCached(cacheKey, freshList);
        }
      },
    })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP error ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (!isMounted) return;
        if (data && !Array.isArray(data) && data.error) {
          throw new Error(data.error);
        }
        const list = extractGamesList(data);
        const existing = gamesByLeagueRef.current[activeLeague];
        const existingIsReal = Array.isArray(existing) && existing.some((g) => g?.dataSource && g.dataSource !== 'mock');
        const nextIsMockOnly = list.length === 0 || list.every((g) => g?.dataSource === 'mock');
        if (!(existingIsReal && nextIsMockOnly)) {
          setGamesByLeague((prev) => ({ ...prev, [activeLeague]: list }));
          setCached(cacheKey, list);
        }
        setErrorByLeague((prev) => ({ ...prev, [activeLeague]: null }));
        setLastUpdated(new Date());
        setLoadingLeague((cur) => (cur === activeLeague ? null : cur));

        list
          .filter((g) => normalizeStatusCategory(g.status) !== 'UPCOMING')
          .sort((a, b) => (normalizeStatusCategory(a.status) === 'LIVE' ? 0 : 1) - (normalizeStatusCategory(b.status) === 'LIVE' ? 0 : 1))
          .slice(0, 2)
          .forEach(prefetchMatch);
      })
      .catch((err) => {
        if (!isMounted) return;
        console.error('Failed to fetch football games:', err);
        if (!cached?.data?.length) {
          setErrorByLeague((prev) => ({
            ...prev,
            [activeLeague]: err.message || 'Unable to load football fixtures right now.',
          }));
        }
        setLoadingLeague((cur) => (cur === activeLeague ? null : cur));
      });

    return () => {
      isMounted = false;
    };
  }, [activeLeague, retryCount, prefetchMatch]);

  const cachedForLeague = getCached(getLeagueCacheKey(activeLeague), GAMES_CACHE_TTL_MS);
  const leagueGames = useMemo(() => {
    if (gamesByLeague[activeLeague] !== undefined) return gamesByLeague[activeLeague];
    if (Array.isArray(cachedForLeague?.data)) return cachedForLeague.data;
    const persisted = readInitialLeagueGames(activeLeague);
    return Array.isArray(persisted) ? persisted : null;
  }, [gamesByLeague, activeLeague, cachedForLeague]);

  const error = errorByLeague[activeLeague] || null;
  const loading =
    loadingLeague === activeLeague ||
    loadingDateKey === `${activeLeague}:${selectedDate}` ||
    (leagueGames === null && !error);

  // Fetch past & future matchday dates for UEFA competitions (UCL, UEL, UECL)
  useEffect(() => {
    if (!EUROPE_SLUGS.has(activeLeague)) return undefined;
    if (europeMatchdaysByLeague[activeLeague]) return undefined;

    let isMounted = true;
    cachedResponseFetch(`/api/football/matchdays/${encodeURIComponent(activeLeague)}`, {
      ttlMs: FINAL_TTL_MS,
      swr: true,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!isMounted || !data || !Array.isArray(data.dates)) return;
        setEuropeMatchdaysByLeague((prev) => ({ ...prev, [activeLeague]: data }));
      })
      .catch(() => {});

    return () => {
      isMounted = false;
    };
  }, [activeLeague, europeMatchdaysByLeague]);

  // Fetch fixtures for a selected UEFA matchday date not yet present in leagueGames
  useEffect(() => {
    if (!EUROPE_SLUGS.has(activeLeague) || !selectedDate) return undefined;
    const hasLoadedDate = (gamesByLeague[activeLeague] || []).some(
      (g) => getGameDateInTz(g, timezone) === selectedDate
    );
    if (hasLoadedDate) return undefined;

    let isMounted = true;
    const key = `${activeLeague}:${selectedDate}`;
    setLoadingDateKey(key);

    cachedResponseFetch(
      `/api/football/games?league=${encodeURIComponent(activeLeague)}&date=${encodeURIComponent(selectedDate)}`,
      { ttlMs: GAMES_CACHE_TTL_MS, swr: true }
    )
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!isMounted || !data) return;
        const dateGames = extractGamesList(data);
        if (dateGames.length > 0) {
          setGamesByLeague((prev) => {
            const existing = prev[activeLeague] || [];
            const seen = new Set(existing.map((g) => g.id));
            const merged = [...existing, ...dateGames.filter((g) => !seen.has(g.id))];
            return { ...prev, [activeLeague]: merged };
          });
        }
        setLoadingDateKey((cur) => (cur === key ? null : cur));
      })
      .catch(() => {
        if (!isMounted) return;
        setLoadingDateKey((cur) => (cur === key ? null : cur));
      });

    return () => {
      isMounted = false;
    };
  }, [activeLeague, selectedDate, gamesByLeague, timezone]);

  const gameDates = useMemo(() => {
    const entries = leagueGames ? buildGameDateEntries(leagueGames, timezone, todayStr) : [];
    const mdData = EUROPE_SLUGS.has(activeLeague) ? europeMatchdaysByLeague[activeLeague] : null;
    if (!mdData || !Array.isArray(mdData.dates) || mdData.dates.length === 0) {
      return entries;
    }

    const byDate = new Map(entries.map((e) => [e.date, e]));
    const labelMap = new Map();
    if (Array.isArray(mdData.matchdays)) {
      for (const md of mdData.matchdays) {
        if (!md || !Array.isArray(md.dates)) continue;
        for (const d of md.dates) {
          if (md.label) labelMap.set(d, md.label);
        }
      }
    }

    for (const iso of mdData.dates) {
      if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) continue;
      if (byDate.has(iso)) {
        const existing = byDate.get(iso);
        const label = labelMap.get(iso);
        if (label && !existing.matchdayLabel) {
          byDate.set(iso, { ...existing, matchdayLabel: label });
        }
        continue;
      }
      const [y, m, d] = iso.split('-').map(Number);
      const utcMidday = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
      let weekday = '';
      let shortLabel = iso;
      try {
        weekday = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' }).format(utcMidday);
        shortLabel = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(utcMidday);
      } catch {
        // Fallback to ISO date
      }
      byDate.set(iso, {
        date: iso,
        weekday,
        shortLabel,
        matchdayLabel: labelMap.get(iso) || '',
        isToday: iso === todayStr,
        isPast: iso < todayStr,
        isUpcoming: iso > todayStr,
      });
    }

    return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  }, [leagueGames, activeLeague, europeMatchdaysByLeague, timezone, todayStr]);

  const nextGameDate = useMemo(() => {
    const found = gameDates.find((d) => d.date >= todayStr);
    return found ? found.date : null;
  }, [gameDates, todayStr]);

  const effectiveDate = useMemo(() => {
    if (!leagueGames || gameDates.length === 0) return null;
    if (selectedDate && gameDates.some((d) => d.date === selectedDate)) {
      return selectedDate;
    }
    return pickDefaultGameDate(gameDates, todayStr);
  }, [leagueGames, gameDates, selectedDate, todayStr]);

  const dayGames = useMemo(() => {
    if (!leagueGames) return [];
    if (!effectiveDate) return leagueGames;
    return leagueGames.filter((g) => getGameDateInTz(g, timezone) === effectiveDate);
  }, [leagueGames, effectiveDate, timezone]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return dayGames.filter((g) => {
      const statusCategory = normalizeStatusCategory(g.status);
      const matchStatus = activeStatus === 'All' || statusCategory === activeStatus;
      if (!matchStatus) return false;
      if (!q) return true;
      const homeName = String(g.home || g.homeTeam || g.homeName || '').toLowerCase();
      const awayName = String(g.away || g.awayTeam || g.awayName || '').toLowerCase();
      const homeAbbr = String(g.homeAbbr || g.homeShort || '').toLowerCase();
      const awayAbbr = String(g.awayAbbr || g.awayShort || '').toLowerCase();
      return (
        homeName.includes(q) ||
        awayName.includes(q) ||
        homeAbbr.includes(q) ||
        awayAbbr.includes(q)
      );
    });
  }, [dayGames, activeStatus, search]);

  const handleSelectLeague = (slug) => {
    if (slug === activeLeague) return;
    const cached = getCached(getLeagueCacheKey(slug), GAMES_CACHE_TTL_MS);
    const hasFreshCache = Boolean(cached && !cached.isStale && Array.isArray(cached.data));
    setActiveLeague(slug);
    setSelectedDate(null);
    setErrorByLeague((prev) => ({ ...prev, [slug]: null }));
    setLoadingLeague(hasFreshCache ? null : slug);
  };

  const handleRetry = () => {
    setErrorByLeague((prev) => ({ ...prev, [activeLeague]: null }));
    setLoadingLeague(activeLeague);
    setRetryCount((c) => c + 1);
  };

  const activeLeagueMeta = ALL_COMPETITIONS.find((l) => l.slug === activeLeague) || ALL_COMPETITIONS[0];
  const selectedEntry = gameDates.find((d) => d.date === effectiveDate);
  const selectedLabel = selectedEntry
    ? `${selectedEntry.isToday ? 'Today' : selectedEntry.weekday}, ${selectedEntry.shortLabel}`
    : (effectiveDate || '');

  return (
    <PageLayout
      title="Games"
      subtitle="Fixtures, live scores, and results across the top five leagues and UEFA competitions"
      icon={<FootballLogo />}
      accentColor="#408a71"
    >
      <FootballLeagueBar
        leagues={ALL_COMPETITIONS}
        activeLeague={activeLeague}
        onSelect={handleSelectLeague}
        idPrefix="football-games-league"
        ariaLabel="Select football league or European competition"
      />

      <div style={{ marginTop: '16px', marginBottom: '20px' }}>
        <FootballDateStrip
          dates={gameDates}
          selectedDate={effectiveDate}
          todayDate={todayStr}
          nextGameDate={nextGameDate}
          timezoneAbbr={timezoneAbbr}
          onSelectDate={(date) => setSelectedDate(date)}
          onJumpToday={(targetDate) => setSelectedDate(targetDate || pickDefaultGameDate(gameDates, todayStr))}
          loading={loading && gameDates.length === 0}
        />
      </div>

      <div className="search-bar" id="football-games-search">
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <circle cx="9" cy="9" r="6" stroke="currentColor" strokeWidth="2" />
          <path d="M14 14L18 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
        <input
          type="text"
          placeholder="Search by club name..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Search fixtures by club name"
        />
      </div>

      <div className="games-toolbar">
        <div className="filter-tabs" id="football-game-status-filters">
          {STATUS_FILTERS.map((status) => (
            <button
              type="button"
              key={status}
              className={`filter-tab ${activeStatus === status ? 'active' : ''}`}
              onClick={() => setActiveStatus(status)}
              id={`football-filter-game-${status.toLowerCase()}`}
            >
              {STATUS_LABELS[status]}
            </button>
          ))}
        </div>
        {lastUpdated && selectedLabel && (
          <span className="games-last-updated fb-games-last-updated">
            {activeLeagueMeta.label} • {selectedLabel} • Updated{' '}
            {lastUpdated.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
          </span>
        )}
      </div>

      {loading ? (
        <LoadingState
          variant="games-grid"
          count={6}
          tone="football"
          label={`Loading ${activeLeagueMeta.label} fixtures and results...`}
        />
      ) : error ? (
        <div className="empty-state" role="alert">
          <div className="empty-state-icon" aria-hidden="true">⚠️</div>
          <p className="empty-state-text">{error}</p>
          <button
            type="button"
            className="filter-tab active"
            style={{ marginTop: '16px' }}
            onClick={handleRetry}
            id="football-games-retry-btn"
          >
            Retry
          </button>
        </div>
      ) : filtered.length > 0 ? (
        <div className="data-cards" id="football-games-list">
          {filtered.map((game) => {
            const homeName = game.home || game.homeTeam || game.homeName || 'Home';
            const awayName = game.away || game.awayTeam || game.awayName || 'Away';
            const homeAbbr = String(game.homeAbbr || game.homeShort || homeName.slice(0, 3)).toUpperCase();
            const awayAbbr = String(game.awayAbbr || game.awayShort || awayName.slice(0, 3)).toUpperCase();
            const homeColor = game.homeColor || '#408a71';
            const awayColor = game.awayColor || '#285a48';
            const statusCategory = normalizeStatusCategory(game.status);
            const showScores = statusCategory === 'FINAL' || statusCategory === 'LIVE';
            const statusPill = formatStatusPill(game, statusCategory, formatTime);
            const homeScore = game.homeScore ?? 0;
            const awayScore = game.awayScore ?? 0;
            const homeWon = showScores && Number(homeScore) > Number(awayScore);
            const awayWon = showScores && Number(awayScore) > Number(homeScore);
            const venue = game.venue || game.stadium || game.arena || '';
            const matchdayLabel = game.matchday
              ? `Matchday ${game.matchday}`
              : (game.round || '');

            const statusBadgeStyle =
              statusCategory === 'LIVE'
                ? {
                    background: 'rgba(64, 138, 113, 0.2)',
                    borderColor: '#408a71',
                    color: '#b0e4cc',
                  }
                : undefined;

            return (
              <Link
                to={`/football/games/${game.id}`}
                className="data-card game-card game-card-link"
                key={game.id}
                id={`football-game-${game.id}`}
                aria-label={`${homeName} vs ${awayName}`}
                onMouseEnter={() => prefetchMatch(game)}
                onFocus={() => prefetchMatch(game)}
              >
                <div
                  className="game-date fb-game-card-date"
                  style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}
                >
                  <span>
                    {statusCategory === 'UPCOMING'
                      ? formatDateTime(game.isoDate || game.kickoff || game, { includeWeekday: true, includeYear: true })
                      : formatDate(game.isoDate || game.kickoff || game, { includeWeekday: true, includeYear: true })}
                  </span>
                  {matchdayLabel && (
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.68rem', color: '#a3a3a3' }}>
                      {matchdayLabel}
                    </span>
                  )}
                </div>

                <div className="game-matchup">
                  <div className="game-team fb-game-card-team is-home" style={{ minWidth: 0 }}>
                    <FootballCrest abbr={homeAbbr} name={homeName} color={homeColor} logo={game.homeLogo || ''} size="md" />
                    <span
                      className="game-team-name fb-game-card-team-name"
                    >
                      {homeName}
                    </span>
                  </div>

                  {showScores ? (
                    <div
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        flexShrink: 0,
                        padding: '4px 10px',
                        borderRadius: 'var(--radius-sm)',
                        background: '#111111',
                        border: '1px solid #1f1f1f',
                      }}
                    >
                      <span className={`game-score ${homeWon ? 'winner' : ''}`} style={{ fontSize: '1.15rem' }}>
                        {homeScore}
                      </span>
                      <span style={{ color: '#525252', fontWeight: 700, fontFamily: 'var(--font-mono)' }}>-</span>
                      <span className={`game-score ${awayWon ? 'winner' : ''}`} style={{ fontSize: '1.15rem' }}>
                        {awayScore}
                      </span>
                    </div>
                  ) : (
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        gap: '2px',
                        flexShrink: 0,
                      }}
                    >
                      <span className="game-vs">vs</span>
                      <span
                        style={{
                          fontFamily: 'var(--font-mono)',
                          fontSize: '0.65rem',
                          color: '#a3a3a3',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {statusPill}
                      </span>
                    </div>
                  )}

                  <div className="game-team fb-game-card-team is-away" style={{ minWidth: 0 }}>
                    <span
                      className="game-team-name fb-game-card-team-name"
                    >
                      {awayName}
                    </span>
                    <FootballCrest abbr={awayAbbr} name={awayName} color={awayColor} logo={game.awayLogo || ''} size="md" />
                  </div>
                </div>

                <div className="game-meta" style={{ gap: '8px' }}>
                  <span
                    className={`game-status ${statusCategory.toLowerCase()}`}
                    style={statusBadgeStyle}
                  >
                    {statusCategory === 'LIVE' && (
                      <span
                        aria-hidden="true"
                        style={{
                          display: 'inline-block',
                          width: '6px',
                          height: '6px',
                          borderRadius: '50%',
                          background: '#b0e4cc',
                          marginRight: '5px',
                          verticalAlign: 'middle',
                        }}
                      />
                    )}
                    {statusPill}
                  </span>
                  <span
                    className="game-arena"
                    style={{ flex: 1, textAlign: 'center', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                  >
                    {venue}
                  </span>
                  <span className="game-details-link">Details →</span>
                </div>
              </Link>
            );
          })}
        </div>
      ) : (
        <div className="empty-state">
          <div className="empty-state-icon">🔍</div>
          <p className="empty-state-text">
            {dayGames.length === 0
              ? (selectedLabel
                  ? `No ${activeLeagueMeta.label} matches scheduled for ${selectedLabel}`
                  : `No ${activeLeagueMeta.label} matches available right now`)
              : 'No matches found matching your filter'}
          </p>
        </div>
      )}
    </PageLayout>
  );
}

export default FootballGames;
