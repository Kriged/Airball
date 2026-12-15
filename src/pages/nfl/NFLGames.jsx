import { useState, useEffect, useMemo, useRef } from 'react';
import { Link } from 'react-router-dom';
import PageLayout from '../../components/PageLayout';
import NFLDateStrip from '../../components/nfl/NFLDateStrip';
import { cachedResponseFetch, getCached, setCached } from '../../utils/cache';
import { parseGameDateTime, getDateInTimezone } from '../../utils/timezone';
import { useTimezone } from '../../context/useTimezone';
import { useTeamLogos } from '../../utils/useTeamLogos';

const statusFilters = ['All', 'FINAL', 'LIVE', 'UPCOMING'];
const statusLabels = { All: 'All Games', FINAL: 'Final', LIVE: 'Live', UPCOMING: 'Upcoming' };

function getDateCacheKey(dateStr, timezone) {
  return `nfl_games_date_${dateStr}_${timezone}`;
}

function getDateCacheTtlMs(dateStr, todayStr) {
  if (!dateStr || !todayStr) return 20000;
  if (dateStr < todayStr) return 30 * 60 * 1000;
  if (dateStr === todayStr) return 20 * 1000;
  return 5 * 60 * 1000;
}

function getGameDateInTz(game, timezone) {
  const parsed = parseGameDateTime(game);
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
  if (!dateEntries || dateEntries.length === 0) return todayStr;
  const todayEntry = dateEntries.find((d) => d.date === todayStr);
  if (todayEntry) return todayEntry.date;
  const nextUpcoming = dateEntries.find((d) => d.date > todayStr);
  if (nextUpcoming) return nextUpcoming.date;
  return dateEntries[dateEntries.length - 1].date;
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

function NFLGames() {
  const {
    timezone,
    timezoneAbbr,
    formatDateTime,
    formatDate,
  } = useTimezone();
  const teamLogos = useTeamLogos('nfl');

  const todayStr = useMemo(() => getDateInTimezone(0, timezone), [timezone]);
  const [scheduleGames, setScheduleGames] = useState(null);
  const [scheduleError, setScheduleError] = useState(null);
  const [selectedDate, setSelectedDate] = useState(null);

  const [gamesByKey, setGamesByKey] = useState({});
  const [errorByKey, setErrorByKey] = useState({});
  const [loadingKey, setLoadingKey] = useState(null);
  const [retryCount, setRetryCount] = useState(0);
  const [activeStatus, setActiveStatus] = useState('All');
  const [search, setSearch] = useState('');
  const [lastUpdated, setLastUpdated] = useState(null);
  const scheduleGamesRef = useRef(scheduleGames);

  useEffect(() => {
    scheduleGamesRef.current = scheduleGames;
  }, [scheduleGames]);

  // Fetch NFL schedule window to populate ONLY dates that actually have games
  useEffect(() => {
    let isMounted = true;
    cachedResponseFetch('/api/nfl/games', {
      force: true,
      validate: (d) => Array.isArray(d) && d.length > 0,
    })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP error ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (!isMounted) return;
        const list = Array.isArray(data) ? data : [];
        setScheduleGames(list);
        setScheduleError(null);
      })
      .catch((err) => {
        if (!isMounted) return;
        console.error('Failed to fetch NFL schedule dates:', err);
        setScheduleGames([]);
        setScheduleError(err.message || 'Failed to load NFL games');
      });

    return () => {
      isMounted = false;
    };
  }, [retryCount]);

  const gameDates = useMemo(
    () => (scheduleGames ? buildGameDateEntries(scheduleGames, timezone, todayStr) : []),
    [scheduleGames, timezone, todayStr]
  );

  const nextGameDate = useMemo(() => {
    const found = gameDates.find((d) => d.date >= todayStr);
    return found ? found.date : null;
  }, [gameDates, todayStr]);

  const effectiveDate = useMemo(() => {
    if (scheduleGames === null) return null;
    if (selectedDate && gameDates.some((d) => d.date === selectedDate)) {
      return selectedDate;
    }
    if (gameDates.length === 0) return null;
    return pickDefaultGameDate(gameDates, todayStr);
  }, [scheduleGames, selectedDate, gameDates, todayStr]);

  const cacheKey = effectiveDate ? getDateCacheKey(effectiveDate, timezone) : null;
  const ttlMs = effectiveDate ? getDateCacheTtlMs(effectiveDate, todayStr) : 20000;

  useEffect(() => {
    if (!effectiveDate || !cacheKey) return undefined;

    const cached = getCached(cacheKey, ttlMs);
    if (retryCount === 0 && cached && !cached.isStale && Array.isArray(cached.data) && cached.data.length > 0) {
      return undefined;
    }

    let isMounted = true;
    const url = `/api/nfl/games/today?date=${encodeURIComponent(effectiveDate)}&tz=${encodeURIComponent(timezone)}`;

    cachedResponseFetch(url, {
      force: true,
      validate: (d) => Array.isArray(d) && d.length > 0,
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
        const apiGames = Array.isArray(data) ? data : [];
        // Fall back to matching scheduleGames only when /today succeeds (200 OK) with []
        const validGames =
          apiGames.length > 0
            ? apiGames
            : (scheduleGamesRef.current || []).filter(
                (g) => getGameDateInTz(g, timezone) === effectiveDate
              );
        setGamesByKey((prev) => ({ ...prev, [cacheKey]: validGames }));
        setErrorByKey((prev) => ({ ...prev, [cacheKey]: null }));
        if (validGames.length > 0) {
          setCached(cacheKey, validGames);
        }
        setLastUpdated(new Date());
        setLoadingKey((cur) => (cur === cacheKey ? null : cur));
      })
      .catch((err) => {
        if (!isMounted) return;
        console.error('Failed to fetch NFL games for date:', err);
        if (!cached?.data?.length) {
          setErrorByKey((prev) => ({ ...prev, [cacheKey]: err.message || 'Failed to load games' }));
        }
        setLoadingKey((cur) => (cur === cacheKey ? null : cur));
      });

    return () => {
      isMounted = false;
    };
  }, [cacheKey, effectiveDate, timezone, ttlMs, retryCount]);

  const cachedForView = cacheKey ? getCached(cacheKey, ttlMs) : null;
  const validCachedGames =
    Array.isArray(cachedForView?.data) && cachedForView.data.length > 0
      ? cachedForView.data
      : null;
  const games = (cacheKey ? gamesByKey[cacheKey] : null) ?? validCachedGames ?? [];
  const error = (cacheKey ? errorByKey[cacheKey] : null) || (gameDates.length === 0 ? scheduleError : null);
  const loading =
    scheduleGames === null ||
    (Boolean(cacheKey) &&
      (loadingKey === cacheKey || (gamesByKey[cacheKey] === undefined && !validCachedGames && !error)));

  const handleSelectDate = (nextDate) => {
    const nextKey = getDateCacheKey(nextDate, timezone);
    const nextTtl = getDateCacheTtlMs(nextDate, todayStr);
    const nextCached = getCached(nextKey, nextTtl);
    const hasValidNextCache = Boolean(
      nextCached && !nextCached.isStale && Array.isArray(nextCached.data) && nextCached.data.length > 0
    );
    setSelectedDate(nextDate);
    setErrorByKey((prev) => ({ ...prev, [nextKey]: null }));
    setLoadingKey(hasValidNextCache ? null : nextKey);
  };

  const handleRetry = () => {
    if (cacheKey) {
      setErrorByKey((prev) => ({ ...prev, [cacheKey]: null }));
      setLoadingKey(cacheKey);
    }
    setScheduleError(null);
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

  const selectedEntry = gameDates.find((d) => d.date === effectiveDate);
  const selectedLabel = selectedEntry
    ? `${selectedEntry.isToday ? 'Today' : selectedEntry.weekday}, ${selectedEntry.shortLabel}`
    : (effectiveDate || '');

  return (
    <PageLayout
      title="Games"
      subtitle="Daily finished games, schedules, and detailed box scores"
      icon="🏈"
      accentColor="#457b9d"
      bannerImage="/images/games.png"
    >
      <NFLDateStrip
        dates={gameDates}
        selectedDate={effectiveDate}
        todayDate={todayStr}
        nextGameDate={nextGameDate}
        timezoneAbbr={timezoneAbbr}
        onSelectDate={handleSelectDate}
        onJumpToday={(targetDate) => handleSelectDate(targetDate || pickDefaultGameDate(gameDates, todayStr))}
        loading={scheduleGames === null}
      />

      <div className="search-bar" id="nfl-games-search">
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
        <div className="filter-tabs" id="nfl-game-status-filters">
          {statusFilters.map((s) => (
            <button
              type="button"
              key={s}
              className={`filter-tab ${activeStatus === s ? 'active' : ''}`}
              onClick={() => setActiveStatus(s)}
              id={`nfl-filter-game-${s.toLowerCase()}`}
            >
              {statusLabels[s]}
            </button>
          ))}
        </div>
        {lastUpdated && selectedLabel && (
          <span className="games-last-updated">
            {selectedLabel} • Updated {lastUpdated.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
          </span>
        )}
      </div>

      {loading ? (
        <div className="empty-state">
          <div className="empty-state-icon spinner" style={{ animation: 'spin 2s linear infinite' }}>🏈</div>
          <p className="empty-state-text">Loading NFL schedules and results...</p>
        </div>
      ) : error ? (
        <div className="empty-state" role="alert">
          <div className="empty-state-icon" aria-hidden="true">⚠️</div>
          <p className="empty-state-text">
            Unable to load NFL games right now. Please try again.
          </p>
          <button
            type="button"
            className="filter-tab active"
            style={{ marginTop: '16px' }}
            onClick={handleRetry}
            id="nfl-games-retry-btn"
          >
            Retry
          </button>
        </div>
      ) : filtered.length > 0 ? (
        <div className="data-cards" id="nfl-games-list">
          {filtered.map((game) => {
            const awayAbbr = String(game.awayAbbr || '').toUpperCase();
            const homeAbbr = String(game.homeAbbr || '').toUpperCase();
            const awayLogo = game.awayLogo || teamLogos[awayAbbr];
            const homeLogo = game.homeLogo || teamLogos[homeAbbr];
            const statusUpper = String(game.status || '').toUpperCase();
            const showScores = statusUpper === 'FINAL' || statusUpper === 'LIVE';

            return (
              <Link
                to={`/nfl/games/${game.id}`}
                className="data-card game-card game-card-link"
                key={game.id}
                id={`nfl-game-${game.id}`}
                aria-label={`${game.away} at ${game.home}`}
              >
                <div className="game-date">
                  {statusUpper === 'UPCOMING'
                    ? formatDateTime(game, { includeWeekday: true, includeYear: true })
                    : formatDate(game, { includeWeekday: true, includeYear: true })}
                </div>
                <div className="game-matchup">
                  <div className="game-team">
                    <TeamLogo src={awayLogo} name={game.away} abbr={awayAbbr} />
                    <span className="game-team-name">{game.away || awayAbbr}</span>
                    {showScores && (
                      <span className={`game-score ${game.awayScore > game.homeScore ? 'winner' : ''}`}>
                        {game.awayScore}
                      </span>
                    )}
                  </div>
                  <span className="game-vs">@</span>
                  <div className="game-team">
                    {showScores && (
                      <span className={`game-score ${game.homeScore > game.awayScore ? 'winner' : ''}`}>
                        {game.homeScore}
                      </span>
                    )}
                    <span className="game-team-name">{game.home || homeAbbr}</span>
                    <TeamLogo src={homeLogo} name={game.home} abbr={homeAbbr} />
                  </div>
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
              ? (selectedLabel ? `No NFL games scheduled for ${selectedLabel}` : 'No NFL games scheduled')
              : 'No games found matching your search'}
          </p>
        </div>
      )}
    </PageLayout>
  );
}

export default NFLGames;
