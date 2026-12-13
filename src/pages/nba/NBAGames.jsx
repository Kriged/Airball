import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import PageLayout from '../../components/PageLayout';
import { cachedResponseFetch, getCached, setCached } from '../../utils/cache';
import { useTimezone } from '../../context/useTimezone';

const GAMES_PAGE_SIZE = 48;

function getDailyGamesCacheKey() {
  return `games_list_v3_${new Date().toISOString().slice(0, 10)}`;
}

// BUG-007: Added 'Live' filter option
const statusFilters = ['FINAL', 'All', 'LIVE', 'UPCOMING'];
const statusLabels = { 'All': 'All Games', 'FINAL': 'Final', 'LIVE': 'Live', 'UPCOMING': 'Upcoming' };

function Games() {
  const { formatDateTime, formatDate } = useTimezone();
  const [games, setGames] = useState(() => {
    const cached = getCached(getDailyGamesCacheKey(), 60000);
    return cached ? cached.data : [];
  });
  const [loading, setLoading] = useState(() => !getCached(getDailyGamesCacheKey(), 60000));
  const [error, setError] = useState(null);
  const [retryCount, setRetryCount] = useState(0);
  const [activeStatus, setActiveStatus] = useState('FINAL');
  const [search, setSearch] = useState('');
  const [visibleCount, setVisibleCount] = useState(GAMES_PAGE_SIZE);
  const [lastUpdated, setLastUpdated] = useState(null);

  useEffect(() => {
    const dailyCacheKey = getDailyGamesCacheKey();
    const cached = getCached(dailyCacheKey, 60000);
    if (retryCount === 0 && cached && !cached.isStale) {
      return;
    }

    let isMounted = true;
    // BUG-012: Added res.ok check
    cachedResponseFetch(`/api/games?daily=${dailyCacheKey}`, { force: true })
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
        setGames(validGames);
        setError(null);
        setCached(dailyCacheKey, validGames);
        setCached('games_list', validGames);
        setLastUpdated(new Date());
        setLoading(false);
      })
      .catch((err) => {
        if (!isMounted) return;
        console.error('Failed to fetch games list:', err);
        if (!cached?.data?.length) {
          setError(err.message || 'Failed to load games');
        }
        setLoading(false);
      });

    return () => { isMounted = false; };
  }, [retryCount]);

  const handleRetry = () => {
    setError(null);
    setLoading(true);
    setVisibleCount(GAMES_PAGE_SIZE);
    setRetryCount((c) => c + 1);
  };

  const filtered = games.filter((g) => {
    const normalizedStatus = String(g.status || '').toUpperCase();
    const matchStatus = activeStatus === 'All' || normalizedStatus === activeStatus;
    const q = search.toLowerCase();
    const matchSearch = (g.home || '').toLowerCase().includes(q) ||
      (g.away || '').toLowerCase().includes(q);
    return matchStatus && matchSearch;
  });

  const visibleGames = filtered.slice(0, visibleCount);
  const remainingCount = filtered.length - visibleGames.length;

  return (
    <PageLayout
      title="Games"
      subtitle="Daily finished games, schedules, and detailed box scores"
      icon="🏀"
      accentColor="#457b9d"
      bannerImage="/images/games.png"
    >
      <div className="search-bar" id="games-search">
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
          <circle cx="9" cy="9" r="6" stroke="currentColor" strokeWidth="2" />
          <path d="M14 14L18 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
        <input
          type="text"
          placeholder="Search by team name..."
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setVisibleCount(GAMES_PAGE_SIZE);
          }}
        />
      </div>

      <div className="games-toolbar">
        <div className="filter-tabs" id="game-status-filters">
          {statusFilters.map((s) => (
            <button
              type="button"
              key={s}
              className={`filter-tab ${activeStatus === s ? 'active' : ''}`}
              onClick={() => {
                setActiveStatus(s);
                setVisibleCount(GAMES_PAGE_SIZE);
              }}
              id={`filter-game-${s.toLowerCase()}`}
            >
              {statusLabels[s]}
            </button>
          ))}
        </div>
        {lastUpdated && (
          <span className="games-last-updated">
            Updated {lastUpdated.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
          </span>
        )}
      </div>

      {loading ? (
        <div className="empty-state">
          <div className="empty-state-icon spinner" style={{ animation: 'spin 2s linear infinite' }}>🏀</div>
          <p className="empty-state-text">Loading NBA schedules and results...</p>
        </div>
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
      ) : visibleGames.length > 0 ? (
        <>
          <div className="data-cards" id="games-list">
            {visibleGames.map((game) => (
              <Link to={`/nba/games/${game.id}`} className="data-card game-card game-card-link" key={game.id} id={`game-${game.id}`}>
                <div className="game-date">
                  {game.status === 'UPCOMING'
                    ? formatDateTime(game, { includeWeekday: true, includeYear: true })
                    : formatDate(game, { includeWeekday: true, includeYear: true })}
                </div>
                <div className="game-matchup">
                  <div className="game-team">
                    <span className="game-team-name">{game.away}</span>
                    {/* BUG-007: Show scores for both Final and Live games */}
                    {(['FINAL', 'LIVE'].includes(String(game.status).toUpperCase())) && (
                      <span className={`game-score ${game.awayScore > game.homeScore ? 'winner' : ''}`}>
                        {game.awayScore}
                      </span>
                    )}
                  </div>
                  <span className="game-vs">@</span>
                  <div className="game-team">
                    <span className="game-team-name">{game.home}</span>
                    {(['FINAL', 'LIVE'].includes(String(game.status).toUpperCase())) && (
                      <span className={`game-score ${game.homeScore > game.awayScore ? 'winner' : ''}`}>
                        {game.homeScore}
                      </span>
                    )}
                  </div>
                </div>
                <div className="game-meta">
                  <span className={`game-status ${String(game.status).toLowerCase()}`}>
                    {String(game.status).toUpperCase() === 'FINAL' ? 'FINAL' : game.status}
                  </span>
                  <span className="game-arena">{game.arena}</span>
                  <span className="game-details-link">
                    {String(game.status).toUpperCase() === 'FINAL'
                      ? `${game.away} ${game.awayScore} - ${game.homeScore} ${game.home}`
                      : 'View details →'}
                  </span>
                </div>
              </Link>
            ))}
          </div>
          {remainingCount > 0 && (
            <div className="games-load-more" style={{ display: 'flex', justifyContent: 'center', marginTop: '24px' }}>
              <button
                type="button"
                className="filter-tab active"
                onClick={() => setVisibleCount((prev) => prev + GAMES_PAGE_SIZE)}
                id="games-load-more"
              >
                Load more ({remainingCount} remaining)
              </button>
            </div>
          )}
        </>
      ) : (
        <div className="empty-state">
          <div className="empty-state-icon">🔍</div>
          <p className="empty-state-text">No games found matching your search</p>
        </div>
      )}
    </PageLayout>
  );
}

export default Games;
