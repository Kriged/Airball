import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import PageLayout from '../../components/PageLayout';
import LoadingState from '../../components/LoadingState';
import { cachedResponseFetch, getCached, setCached, peekCachedFetch, STANDINGS_TTL_MS } from '../../utils/cache';
import { useTeamLogos } from '../../utils/useTeamLogos';

const STANDINGS_CACHE_KEY = 'nfl:standings';

function formatStandingsDiff(team) {
  if (team.diff !== undefined && team.diff !== null && team.diff !== '') {
    const num = Number(team.diff);
    if (!Number.isNaN(num) && !String(team.diff).startsWith('+') && num > 0) {
      return `+${num}`;
    }
    return String(team.diff);
  }
  if (team.pf !== undefined && team.pa !== undefined) {
    const pf = Number(team.pf);
    const pa = Number(team.pa);
    if (!Number.isNaN(pf) && !Number.isNaN(pa)) {
      const diff = pf - pa;
      return diff > 0 ? `+${diff}` : String(diff);
    }
  }
  return '-';
}

function NFLStandings() {
  const [standingsData, setStandingsData] = useState(() => {
    const cached = getCached(STANDINGS_CACHE_KEY, STANDINGS_TTL_MS);
    if (cached?.data) return cached.data;
    const persisted = peekCachedFetch('/api/nfl/standings');
    return persisted || { AFC: [], NFC: [] };
  });
  const [loading, setLoading] = useState(
    () => !(getCached(STANDINGS_CACHE_KEY, STANDINGS_TTL_MS) || peekCachedFetch('/api/nfl/standings'))
  );
  const [error, setError] = useState(null);
  const [retryCount, setRetryCount] = useState(0);
  const [activeConf, setActiveConf] = useState('AFC');

  const teamLogos = useTeamLogos('nfl');

  useEffect(() => {
    const cached = getCached(STANDINGS_CACHE_KEY, STANDINGS_TTL_MS);
    if (retryCount === 0 && cached && !cached.isStale) {
      return;
    }

    let isMounted = true;
    cachedResponseFetch('/api/nfl/standings', {
      force: retryCount > 0,
      ttlMs: STANDINGS_TTL_MS,
      swr: retryCount === 0,
      onRevalidate: (fresh) => {
        if (!isMounted || !fresh || fresh.error) return;
        const valid = {
          AFC: Array.isArray(fresh.AFC) ? fresh.AFC : [],
          NFC: Array.isArray(fresh.NFC) ? fresh.NFC : [],
        };
        setStandingsData(valid);
        setCached(STANDINGS_CACHE_KEY, valid);
      },
    })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP error ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (!isMounted) return;
        if (!data || typeof data !== 'object' || data.error) {
          throw new Error(data?.error || 'Failed to load NFL standings');
        }
        const validData = {
          AFC: Array.isArray(data.AFC) ? data.AFC : [],
          NFC: Array.isArray(data.NFC) ? data.NFC : [],
        };
        setStandingsData(validData);
        setCached(STANDINGS_CACHE_KEY, validData);
        setError(null);
        setLoading(false);
      })
      .catch((err) => {
        if (!isMounted) return;
        console.error('Failed to fetch NFL standings:', err);
        if (!cached?.data) {
          setError(err.message || 'Unable to load NFL standings right now. Please try again.');
        }
        setLoading(false);
      });

    return () => { isMounted = false; };
  }, [retryCount]);

  const handleRetry = () => {
    setError(null);
    setLoading(true);
    setRetryCount((c) => c + 1);
  };

  const standings = standingsData[activeConf] || [];
  const hasDivisions = standings.some((team) => Boolean(team.division));
  const divisions = {};
  if (hasDivisions) {
    standings.forEach((team) => {
      const div = team.division || 'Division';
      if (!divisions[div]) divisions[div] = [];
      divisions[div].push(team);
    });
  }

  const renderStandingsTable = (teams, wrapperId) => (
    <div className="data-table-wrapper" id={wrapperId}>
      <table className="data-table">
        <thead>
          <tr>
            <th>#</th>
            <th>Team</th>
            <th>W</th>
            <th>L</th>
            <th>T</th>
            <th>PCT</th>
            <th>PF</th>
            <th>PA</th>
            <th>DIFF</th>
            <th>Streak</th>
          </tr>
        </thead>
        <tbody>
          {teams.map((team) => (
            <tr key={team.abbr}>
              <td>
                <span className={`standings-rank ${team.rank > 0 && team.rank <= 7 ? 'playoff' : ''}`}>
                  {team.rank || '-'}
                </span>
              </td>
              <td className="team-name">
                <Link to={`/nfl/teams/${team.abbr}`} className="td-team-link">
                  {teamLogos[team.abbr] ? (
                    <img
                      src={teamLogos[team.abbr]}
                      alt=""
                      className="table-team-logo"
                      onError={(e) => { e.currentTarget.style.display = 'none'; }}
                    />
                  ) : null}
                  {team.team}
                </Link>
              </td>
              <td className="highlight">{team.wins}</td>
              <td>{team.losses}</td>
              <td>{team.ties ?? 0}</td>
              <td>{team.pct}</td>
              <td>{team.pf ?? '-'}</td>
              <td>{team.pa ?? '-'}</td>
              <td>{formatStandingsDiff(team)}</td>
              <td>
                <span className={`streak-badge ${team.streak?.startsWith('W') ? 'win-streak' : 'loss-streak'}`}>
                  {team.streak || '-'}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <PageLayout
      title="Standings"
      subtitle="Conference and division standings with live records"
      icon="📋"
      accentColor="#1d3557"
      bannerImage="/images/standings.png"
    >
      <div className="filter-tabs" id="nfl-standings-conf-tabs">
        <button
          type="button"
          className={`filter-tab ${activeConf === 'AFC' ? 'active' : ''}`}
          onClick={() => setActiveConf('AFC')}
          id="nfl-standings-afc"
        >
          AFC Conference
        </button>
        <button
          type="button"
          className={`filter-tab ${activeConf === 'NFC' ? 'active' : ''}`}
          onClick={() => setActiveConf('NFC')}
          id="nfl-standings-nfc"
        >
          NFC Conference
        </button>
      </div>

      {loading ? (
        <LoadingState
          variant="table"
          count={10}
          label="Loading NFL conference standings..."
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
            id="nfl-standings-retry-btn"
          >
            Retry
          </button>
        </div>
      ) : (
        <>
          {hasDivisions ? (
            Object.entries(divisions).map(([divName, teams]) => (
              <div key={divName} className="nfl-division-group">
                <div className="nfl-division-title">{divName}</div>
                {renderStandingsTable(teams)}
              </div>
            ))
          ) : (
            renderStandingsTable(standings, 'nfl-standings-table')
          )}

          <div className="standings-legend">
            <div className="legend-item">
              <span className="legend-color playoff" />
              <span>Playoff Seed (1-7)</span>
            </div>
          </div>
        </>
      )}
    </PageLayout>
  );
}

export default NFLStandings;
