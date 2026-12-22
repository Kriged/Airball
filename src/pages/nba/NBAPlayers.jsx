import { useState, useEffect, useRef } from 'react';
import PageLayout from '../../components/PageLayout';
import PlayerModal from '../../components/PlayerModal';
import LoadingState, { LoadingSpinner } from '../../components/LoadingState';
import { cachedResponseFetch, getCached, setCached } from '../../utils/cache';

const PLAYERS_CACHE_KEY = 'players';

// Position filters list
const positions = ['All', 'PG', 'SG', 'SF', 'PF', 'C'];

function Players() {
  const [players, setPlayers] = useState(() => {
    const cached = getCached(PLAYERS_CACHE_KEY, 300000);
    return cached ? cached.data : [];
  });
  const [loading, setLoading] = useState(() => !getCached(PLAYERS_CACHE_KEY, 300000));
  const [search, setSearch] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [activePos, setActivePos] = useState('All');
  const [selectedPlayer, setSelectedPlayer] = useState(null);
  const searchTimeoutRef = useRef(null);

  useEffect(() => {
    const cached = getCached(PLAYERS_CACHE_KEY, 300000);
    if (cached && !cached.isStale) {
      return;
    }

    let isMounted = true;
    cachedResponseFetch('/api/players')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP error ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (!isMounted) return;
        const validPlayers = data || [];
        setPlayers(validPlayers);
        setCached(PLAYERS_CACHE_KEY, validPlayers);
        setLoading(false);
      })
      .catch((err) => {
        if (!isMounted) return;
        console.error('Failed to fetch players:', err);
        setLoading(false);
      });

    return () => { isMounted = false; };
  }, []);

  // Debounced search against BallDontLie backend API for historical & active players
  useEffect(() => {
    if (searchTimeoutRef.current) {
      clearTimeout(searchTimeoutRef.current);
    }

    const trimmed = search.trim();
    if (trimmed.length < 2) return;

    let cancelled = false;
    searchTimeoutRef.current = setTimeout(() => {
      cachedResponseFetch(`/api/players?search=${encodeURIComponent(trimmed)}`)
        .then((res) => (res.ok ? res.json() : []))
        .then((searchResults) => {
          if (cancelled) return;
          if (Array.isArray(searchResults) && searchResults.length > 0) {
            setPlayers((prev) => {
              const existingIds = new Set(prev.map((p) => p.id));
              const newPlayers = searchResults.filter((p) => !existingIds.has(p.id));
              return newPlayers.length > 0 ? [...newPlayers, ...prev] : prev;
            });
          }
          setIsSearching(false);
        })
        .catch(() => {
          if (!cancelled) setIsSearching(false);
        });
    }, 350);

    return () => {
      cancelled = true;
      if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
    };
  }, [search]);

  const filtered = players.filter((p) => {
    const q = search.toLowerCase();
    const matchSearch = (p.name || '').toLowerCase().includes(q) ||
                        (p.team || '').toLowerCase().includes(q);
    const matchPos = activePos === 'All' || p.pos === activePos;
    return matchSearch && matchPos;
  });

  return (
    <PageLayout
      title="Players"
      subtitle="Search and explore NBA players from all eras"
      icon="🏃"
      accentColor="#e63946"
      bannerImage="/images/players.png"
    >
      {/* Search */}
      <div className="search-bar" id="players-search">
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
          <circle cx="9" cy="9" r="6" stroke="currentColor" strokeWidth="2"/>
          <path d="M14 14L18 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
        </svg>
        <input
          type="text"
          placeholder="Search players by name or team..."
          value={search}
          onChange={(e) => {
            const value = e.target.value;
            setSearch(value);
            setIsSearching(value.trim().length >= 2);
          }}
        />
        {isSearching && (
          <LoadingSpinner size={14} label="Searching players..." />
        )}
      </div>

      {/* Position Filters */}
      <div className="filter-tabs" id="position-filters">
        {positions.map((pos) => (
          <button
            key={pos}
            className={`filter-tab ${activePos === pos ? 'active' : ''}`}
            onClick={() => setActivePos(pos)}
            id={`filter-${pos.toLowerCase()}`}
          >
            {pos === 'All' ? 'All Positions' : pos}
          </button>
        ))}
      </div>

      {/* Table */}
      {loading ? (
        <LoadingState variant="table" count={8} label="Loading active NBA player statistics..." />
      ) : filtered.length > 0 ? (
        <div className="data-table-wrapper" id="players-table">
          <table className="data-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Player</th>
                <th>Team</th>
                <th>Pos</th>
                <th>PPG</th>
                <th>RPG</th>
                <th>APG</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((player, i) => (
                <tr
                  key={player.id}
                  onClick={() => setSelectedPlayer(player)}
                  style={{ cursor: 'pointer' }}
                  title="Click to view full player profile & draft specs"
                >
                  <td>{i + 1}</td>
                  <td className="player-name">{player.name}</td>
                  <td>{player.team}</td>
                  <td><span className="accent">{player.pos}</span></td>
                  <td className="highlight">{player.ppg}</td>
                  <td>{player.rpg}</td>
                  <td>{player.apg}</td>
                  <td>
                    <span className={`status-badge status-${(player.status || 'active').toLowerCase()}`}>
                      {player.status || 'Active'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="empty-state">
          <div className="empty-state-icon">🔍</div>
          <p className="empty-state-text">No players found matching your search</p>
        </div>
      )}

      {selectedPlayer && (
        <PlayerModal
          player={selectedPlayer}
          teamName={selectedPlayer.team}
          onClose={() => setSelectedPlayer(null)}
        />
      )}
    </PageLayout>
  );
}

export default Players;

