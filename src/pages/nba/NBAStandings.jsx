import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import PageLayout from '../../components/PageLayout';
import LoadingState from '../../components/LoadingState';
import { cachedResponseFetch, getCached, setCached, peekCachedFetch, STANDINGS_TTL_MS } from '../../utils/cache';
import { useTeamLogos } from '../../utils/useTeamLogos';

const STANDINGS_CACHE_KEY = 'standings';

function Standings() {
  const [standingsData, setStandingsData] = useState(() => {
    const cached = getCached(STANDINGS_CACHE_KEY, STANDINGS_TTL_MS);
    if (cached?.data) return cached.data;
    const persisted = peekCachedFetch('/api/standings');
    return persisted || { Eastern: [], Western: [] };
  });
  const [loading, setLoading] = useState(
    () => !(getCached(STANDINGS_CACHE_KEY, STANDINGS_TTL_MS) || peekCachedFetch('/api/standings'))
  );
  const [activeConf, setActiveConf] = useState('Eastern');
  
  const teamLogos = useTeamLogos('nba');

  useEffect(() => {
    const cached = getCached(STANDINGS_CACHE_KEY, STANDINGS_TTL_MS);
    if (cached && !cached.isStale) {
      return;
    }

    let isMounted = true;
    cachedResponseFetch('/api/standings', {
      ttlMs: STANDINGS_TTL_MS,
      swr: true,
      onRevalidate: (fresh) => {
        if (!isMounted || !fresh) return;
        setStandingsData(fresh);
        setCached(STANDINGS_CACHE_KEY, fresh);
      },
    })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP error ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (!isMounted) return;
        const validData = data || { Eastern: [], Western: [] };
        setStandingsData(validData);
        setCached(STANDINGS_CACHE_KEY, validData);
        setLoading(false);
      })
      .catch((err) => {
        if (!isMounted) return;
        console.error('Failed to fetch standings:', err);
        setLoading(false);
      });

    return () => { isMounted = false; };
  }, []);

  const standings = standingsData[activeConf] || [];

  return (
    <PageLayout
      title="Standings"
      subtitle="Conference and division standings with live records"
      icon="📋"
      accentColor="#1d3557"
      bannerImage="/images/standings.png"
    >
      <div className="filter-tabs" id="standings-conf-tabs">
        <button
          className={`filter-tab ${activeConf === 'Eastern' ? 'active' : ''}`}
          onClick={() => setActiveConf('Eastern')}
          id="standings-eastern"
        >
          Eastern Conference
        </button>
        <button
          className={`filter-tab ${activeConf === 'Western' ? 'active' : ''}`}
          onClick={() => setActiveConf('Western')}
          id="standings-western"
        >
          Western Conference
        </button>
      </div>

      {loading ? (
        <LoadingState variant="table" count={10} label="Loading NBA conference standings..." />
      ) : (
        <>
          <div className="data-table-wrapper" id="standings-table">
        <table className="data-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Team</th>
              <th>W</th>
              <th>L</th>
              <th>PCT</th>
              <th>GB</th>
              <th>Streak</th>
              <th>L10</th>
            </tr>
          </thead>
          <tbody>
            {standings.map((team) => (
              <tr key={team.abbr}>
                <td>
                  <span className={`standings-rank ${team.rank <= 6 ? 'playoff' : team.rank <= 10 ? 'playin' : ''}`}>
                    {team.rank}
                  </span>
                </td>
                <td className="team-name">
                  <Link to={`/nba/teams/${team.abbr}`} className="td-team-link">
                    {teamLogos[team.abbr] ? <img src={teamLogos[team.abbr]} alt="" className="table-team-logo" onError={(e) => { e.currentTarget.style.display = 'none'; }} /> : null}
                    {team.team}
                  </Link>
                </td>
                <td className="highlight">{team.wins}</td>
                <td>{team.losses}</td>
                <td>{team.pct}</td>
                <td>{team.gb}</td>
                <td>
                  <span className={`streak-badge ${team.streak?.startsWith('W') ? 'win-streak' : 'loss-streak'}`}>
                    {team.streak}
                  </span>
                </td>
                <td>{team.last10}</td>
              </tr>
            ))}
          </tbody>
        </table>
          </div>

          <div className="standings-legend">
            <div className="legend-item">
              <span className="legend-color playoff" />
              <span>Playoff Seed (1-6)</span>
            </div>
            <div className="legend-item">
              <span className="legend-color playin" />
              <span>Play-In (7-10)</span>
            </div>
          </div>
        </>
      )}
    </PageLayout>
  );
}

export default Standings;
