import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Link } from 'react-router-dom';
import PageLayout from '../../components/PageLayout';
import NBADateStrip from '../../components/nba/NBADateStrip';
import LoadingState from '../../components/LoadingState';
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
import { useTimezone } from '../../context/useTimezone';
import { useTeamLogos } from '../../utils/useTeamLogos';

const statusFilters = ['All', 'FINAL', 'LIVE', 'UPCOMING'];
const statusLabels = { All: 'All Games', FINAL: 'Final', LIVE: 'Live', UPCOMING: 'Upcoming' };

function getDateCacheKey(dateStr, timezone) {
  return `nba_games_date_${dateStr}_${timezone}`;
}

function getDateCacheTtlMs(dateStr, todayStr) {
  if (!dateStr || !todayStr) return LIVE_TTL_MS;
  if (dateStr < todayStr) return FINAL_TTL_MS;
  if (dateStr === todayStr) return LIVE_TTL_MS;
  return UPCOMING_TTL_MS;
}

function TeamLogo({ src, name, abbr }) {
  const [erroredSrc, setErroredSrc] = useState(null);

  if (!src || erroredSrc === src) {
    return (
      <span className="nba-logo-fallback" title={name}>
        {abbr || name}
      </span>
    );
  }

  return (
    <img
      src={src}
      alt={name}
      title={name}
      className="nba-card-team-logo"
      onError={() => setErroredSrc(src)}
    />
  );
}

function Games() {
  const {
    timezone,
    timezoneAbbr,
    visibleRange,
    clampToVisibleRange,
    formatDateTime,
    formatDate,
  } = useTimezone();
  const teamLogos = useTeamLogos('nba');

  const [selectedDate, setSelectedDate] = useState(() => visibleRange.today);
  const effectiveDate = useMemo(
    () => clampToVisibleRange(selectedDate),
    [clampToVisibleRange, selectedDate]
  );

  const cacheKey = getDateCacheKey(effectiveDate, timezone);
  const ttlMs = getDateCacheTtlMs(effectiveDate, visibleRange.today);
  const gamesUrl = `/api/nba/games/today?date=${encodeURIComponent(effectiveDate)}&tz=${encodeURIComponent(timezone)}`;
  const prefetchedGamesRef = useRef(new Set());

  const [gamesByKey, setGamesByKey] = useState(() => {
    const cached = getCached(cacheKey, ttlMs);
    if (cached) return { [cacheKey]: cached.data };
    const persisted = peekCachedFetch(gamesUrl);
    return Array.isArray(persisted) ? { [cacheKey]: persisted } : {};
  });
  const [errorByKey, setErrorByKey] = useState({});
  const [loadingKey, setLoadingKey] = useState(() => (getCached(cacheKey, ttlMs) || Array.isArray(peekCachedFetch(gamesUrl)) ? null : cacheKey));
  const [retryCount, setRetryCount] = useState(0);
  const [activeStatus, setActiveStatus] = useState('All');
  const [search, setSearch] = useState('');
  const [lastUpdated, setLastUpdated] = useState(null);

  const prefetchGameDetails = useCallback((game) => {
    if (!game || !game.id) return;
    const statusUpper = String(game.status || '').toUpperCase();
    if (statusUpper === 'UPCOMING') return;
    const key = `${game.id}:${statusUpper}`;
    if (prefetchedGamesRef.current.has(key)) return;
    prefetchedGamesRef.current.add(key);

    const detailTtl = isFinalStatus(statusUpper) ? FINAL_TTL_MS : LIVE_TTL_MS;
    prefetchCachedFetch(`/api/games/${game.id}`, { ttlMs: detailTtl });
    prefetchCachedFetch(`/api/games/${game.id}/boxscore`, { ttlMs: detailTtl });
    prefetchCachedFetch(`/api/games/${game.id}/playbyplay`, { ttlMs: detailTtl });
    prefetchCachedFetch(`/api/games/${game.id}/shots`, { ttlMs: detailTtl });
  }, []);

  useEffect(() => {
    const cached = getCached(cacheKey, ttlMs);
    if (retryCount === 0 && cached && !cached.isStale) {
      return;
    }

    let isMounted = true;
    const url = `/api/nba/games/today?date=${encodeURIComponent(effectiveDate)}&tz=${encodeURIComponent(timezone)}`;

    cachedResponseFetch(url, { force: retryCount > 0, ttlMs })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP error ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (!isMounted) return;
        if (data && !Array.isArray(data) && data.error) {
          throw new Error(data.error);
        }
        const validGames = Array.isArray(data) ? data : [];
        setGamesByKey((prev) => ({ ...prev, [cacheKey]: validGames }));
        setErrorByKey((prev) => ({ ...prev, [cacheKey]: null }));
        setCached(cacheKey, validGames);
        setLastUpdated(new Date());
        setLoadingKey((cur) => (cur === cacheKey ? null : cur));

        validGames
          .filter((g) => String(g.status || '').toUpperCase() !== 'UPCOMING')
          .sort((a, b) => (a.status === 'LIVE' ? 0 : 1) - (b.status === 'LIVE' ? 0 : 1))
          .slice(0, 2)
          .forEach(prefetchGameDetails);
      })
      .catch((err) => {
        if (!isMounted) return;
        console.error('Failed to fetch NBA games for date:', err);
        if (!cached?.data?.length) {
          setErrorByKey((prev) => ({ ...prev, [cacheKey]: err.message || 'Failed to load games' }));
        }
        setLoadingKey((cur) => (cur === cacheKey ? null : cur));
      });

    return () => {
      isMounted = false;
    };
  }, [cacheKey, effectiveDate, timezone, ttlMs, retryCount, prefetchGameDetails]);

  const cachedForView = getCached(cacheKey, ttlMs);
  const persistedForView = peekCachedFetch(gamesUrl);
  const games = gamesByKey[cacheKey] ?? cachedForView?.data ?? (Array.isArray(persistedForView) ? persistedForView : []);
  const error = errorByKey[cacheKey] || null;
  const loading = loadingKey === cacheKey || (gamesByKey[cacheKey] === undefined && !cachedForView && !Array.isArray(persistedForView) && !error);

  const handleSelectDate = (nextDate) => {
    const clamped = clampToVisibleRange(nextDate);
    const nextKey = getDateCacheKey(clamped, timezone);
    const nextTtl = getDateCacheTtlMs(clamped, visibleRange.today);
    const nextCached = getCached(nextKey, nextTtl);
    setSelectedDate(clamped);
    setErrorByKey((prev) => ({ ...prev, [nextKey]: null }));
    setLoadingKey(nextCached && !nextCached.isStale ? null : nextKey);
  };

  const handleRetry = () => {
    setErrorByKey((prev) => ({ ...prev, [cacheKey]: null }));
    setLoadingKey(cacheKey);
    setRetryCount((c) => c + 1);
  };

  const filtered = games.filter((g) => {
    const normalizedStatus = String(g.status || '').toUpperCase();
    const matchStatus = activeStatus === 'All' || normalizedStatus === activeStatus;
    const q = search.toLowerCase();
    const matchSearch =
      (g.home || '').toLowerCase().includes(q) ||
      (g.away || '').toLowerCase().includes(q) ||
      (g.homeAbbr || '').toLowerCase().includes(q) ||
      (g.awayAbbr || '').toLowerCase().includes(q);
    return matchStatus && matchSearch;
  });

  const selectedEntry = visibleRange.dates.find((d) => d.date === effectiveDate);
  const selectedLabel = selectedEntry
    ? `${selectedEntry.isToday ? 'Today' : selectedEntry.weekday}, ${selectedEntry.shortLabel}`
    : effectiveDate;

  return (
    <PageLayout
      title="Games"
      subtitle="Daily finished games, schedules, and detailed box scores"
      icon="🏀"
      accentColor="#457b9d"
      bannerImage="/images/games.png"
    >
      <NBADateStrip
        dates={visibleRange.dates}
        selectedDate={effectiveDate}
        todayDate={visibleRange.today}
        timezoneAbbr={timezoneAbbr}
        onSelectDate={handleSelectDate}
        onJumpToday={() => handleSelectDate(visibleRange.today)}
        loading={loading}
      />

      <div className="search-bar" id="games-search">
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
          <circle cx="9" cy="9" r="6" stroke="currentColor" strokeWidth="2" />
          <path d="M14 14L18 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
        <input
          type="text"
          placeholder="Search by team name..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <div className="games-toolbar">
        <div className="filter-tabs" id="game-status-filters">
          {statusFilters.map((s) => (
            <button
              type="button"
              key={s}
              className={`filter-tab ${activeStatus === s ? 'active' : ''}`}
              onClick={() => setActiveStatus(s)}
              id={`filter-game-${s.toLowerCase()}`}
            >
              {statusLabels[s]}
            </button>
          ))}
        </div>
        {lastUpdated && (
          <span className="games-last-updated">
            {selectedLabel} • Updated {lastUpdated.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
          </span>
        )}
      </div>

      {loading ? (
        <LoadingState
          variant="games-grid"
          count={6}
          label="Loading NBA schedules and results..."
        />
      ) : error ? (
        <div className="empty-state" role="alert">
          <div className="empty-state-icon" aria-hidden="true">⚠️</div>
          <p className="empty-state-text">
            Unable to load NBA games right now. Please try again.
          </p>
          <button
            type="button"
            className="filter-tab active"
            style={{ marginTop: '16px' }}
            onClick={handleRetry}
            id="games-retry-btn"
          >
            Retry
          </button>
        </div>
      ) : filtered.length > 0 ? (
        <div className="data-cards" id="games-list">
          {filtered.map((game) => {
            const awayLogo = game.awayLogo || teamLogos[game.awayAbbr];
            const homeLogo = game.homeLogo || teamLogos[game.homeAbbr];
            const statusUpper = String(game.status || '').toUpperCase();
            const showScores = statusUpper === 'FINAL' || statusUpper === 'LIVE';

            return (
              <Link
                to={`/nba/games/${game.id}`}
                className="data-card game-card game-card-link"
                key={game.id}
                id={`game-${game.id}`}
                aria-label={`${game.away} at ${game.home}`}
                onMouseEnter={() => prefetchGameDetails(game)}
                onFocus={() => prefetchGameDetails(game)}
              >
                <div className="game-date">
                  {statusUpper === 'UPCOMING'
                    ? formatDateTime(game, { includeWeekday: true, includeYear: true })
                    : formatDate(game, { includeWeekday: true, includeYear: true })}
                </div>
                <div className="game-matchup nba-centered-matchup">
                  <TeamLogo src={awayLogo} name={game.away} abbr={game.awayAbbr} />
                  {showScores && (
                    <span className={`game-score ${game.awayScore > game.homeScore ? 'winner' : ''}`}>
                      {game.awayScore}
                    </span>
                  )}
                  <span className="game-vs">@</span>
                  {showScores && (
                    <span className={`game-score ${game.homeScore > game.awayScore ? 'winner' : ''}`}>
                      {game.homeScore}
                    </span>
                  )}
                  <TeamLogo src={homeLogo} name={game.home} abbr={game.homeAbbr} />
                </div>
                <div className="game-meta">
                  <span className={`game-status ${statusUpper.toLowerCase()}`}>
                    {statusUpper === 'FINAL' ? 'FINAL' : game.status}
                  </span>
                  <span className="game-arena">{game.arena}</span>
                  <span className="game-details-link">
                    {statusUpper === 'FINAL'
                      ? `${game.away} ${game.awayScore} - ${game.homeScore} ${game.home}`
                      : 'View details →'}
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
      ) : (
        <div className="empty-state">
          <div className="empty-state-icon">🔍</div>
          <p className="empty-state-text">
            {games.length === 0
              ? `No NBA games scheduled for ${selectedLabel}`
              : 'No games found matching your search'}
          </p>
        </div>
      )}
    </PageLayout>
  );
}

export default Games;
