import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import PageLayout from '../../components/PageLayout';
import { cachedResponseFetch, getCached, setCached } from '../../utils/cache';
import { useTimezone } from '../../context/useTimezone';

const GAMES_CACHE_KEY = `games_list_v3_${new Date().toISOString().slice(0, 10)}`;

// BUG-007: Added 'Live' filter option
const statusFilters = ['FINAL', 'All', 'LIVE', 'UPCOMING'];
const statusLabels = { 'All': 'All Games', 'FINAL': 'Final', 'LIVE': 'Live', 'UPCOMING': 'Upcoming' };

function Games() {
  const { formatDateTime, formatDate } = useTimezone();
  const [games, setGames] = useState(() => {
    const cached = getCached(GAMES_CACHE_KEY, 60000);
    return cached ? cached.data : [];
  });
  const [loading, setLoading] = useState(() => !getCached(GAMES_CACHE_KEY, 60000));
  const [activeStatus, setActiveStatus] = useState('FINAL');
  const [search, setSearch] = useState('');
  const [lastUpdated, setLastUpdated] = useState(null);

  useEffect(() => {
    const cached = getCached(GAMES_CACHE_KEY, 60000);
    if (cached && !cached.isStale) {
      return;
    }

    let isMounted = true;
    // BUG-012: Added res.ok check
    cachedResponseFetch(`/api/games?daily=${GAMES_CACHE_KEY}`, { force: true })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP error ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (!isMounted) return;
        const validGames = data || [];
        setGames(validGames);
        setCached(GAMES_CACHE_KEY, validGames);
        setCached('games_list', validGames);
        setLastUpdated(new Date());
        setLoading(false);
      })
      .catch((err) => {
        if (!isMounted) return;
        console.error('Failed to fetch games list:', err);
        setLoading(false);
      });

    return () => { isMounted = false; };
  }, []);

  const filtered = games.filter((g) => {
    const normalizedStatus = String(g.status || '').toUpperCase();
    const matchStatus = activeStatus === 'All' || normalizedStatus === activeStatus;
    const q = search.toLowerCase();
    const matchSearch = (g.home || '').toLowerCase().includes(q) ||
                        (g.away || '').toLowerCase().includes(q);
    return matchStatus && matchSearch;
  });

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
          <circle cx="9" cy="9" r="6" stroke="currentColor" strokeWidth="2"/>
          <path d="M14 14L18 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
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
            Updated {lastUpdated.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
          </span>
        )}
      </div>

      {loading ? (
        <div className="empty-state">
          <div className="empty-state-icon spinner" style={{ animation: 'spin 2s linear infinite' }}>🏀</div>
          <p className="empty-state-text">Loading NBA schedules and results...</p>
        </div>
      ) : filtered.length > 0 ? (
        <div className="data-cards" id="games-list">
          {filtered.map((game) => (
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
