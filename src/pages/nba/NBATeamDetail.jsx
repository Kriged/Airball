import { useState, useEffect, useMemo } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useTeamLogos } from '../../utils/useTeamLogos';
import { useTimezone } from '../../context/useTimezone';
import { cachedResponseFetch, peekCachedFetch, STANDINGS_TTL_MS } from '../../utils/cache';
import LoadingState from '../../components/LoadingState';
import './TeamDetail.css';

const isValidTeamInfo = (d) => Boolean(d && typeof d === 'object' && typeof d.wins === 'number');
const isValidRoster = (d) => Array.isArray(d) && d.length > 0;

function formatStat(val, decimals = 1) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '—';
  return Number(val).toFixed(decimals);
}

function formatPct(val) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '—';
  return `${Number(val).toFixed(1)}%`;
}

function formatDiff(val) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '—';
  const num = Number(val);
  if (num > 0) return `+${num.toFixed(1)}`;
  return num.toFixed(1);
}

function TeamDetail() {
  const { teamAbbr } = useParams();
  const abbr = (teamAbbr || '').toUpperCase();
  return <TeamDetailContent key={abbr} abbr={abbr} />;
}

function TeamDetailContent({ abbr }) {
  const { formatDate, formatDateTime } = useTimezone();
  const [teamInfo, setTeamInfo] = useState(() =>
    peekCachedFetch(`/api/nba/team/${abbr}/info`, { validate: isValidTeamInfo })
  );
  const [schedule, setSchedule] = useState(() => {
    const cached = peekCachedFetch(`/api/nba/team/${abbr}/schedule`);
    return Array.isArray(cached) ? cached : [];
  });
  const [roster, setRoster] = useState(() => {
    const cached = peekCachedFetch(`/api/nba/team/${abbr}/roster`, { validate: isValidRoster });
    return Array.isArray(cached) ? cached : [];
  });
  const [activeTab, setActiveTab] = useState('schedule');
  const [loadingInfo, setLoadingInfo] = useState(
    () => !peekCachedFetch(`/api/nba/team/${abbr}/info`, { validate: isValidTeamInfo })
  );
  const [loadingSchedule, setLoadingSchedule] = useState(
    () => !Array.isArray(peekCachedFetch(`/api/nba/team/${abbr}/schedule`))
  );
  const [loadingRoster, setLoadingRoster] = useState(
    () => !peekCachedFetch(`/api/nba/team/${abbr}/roster`, { validate: isValidRoster })
  );
  const [error, setError] = useState(null);
  const [rosterError, setRosterError] = useState(null);
  const [rosterRetryCount, setRosterRetryCount] = useState(0);
  const [schedFilter, setSchedFilter] = useState('all');
  const [expandedPlayerId, setExpandedPlayerId] = useState(null);

  const teamLogos = useTeamLogos('nba');

  useEffect(() => {
    let cancelled = false;

    cachedResponseFetch(`/api/nba/team/${abbr}/info`, {
      ttlMs: STANDINGS_TTL_MS,
      swr: true,
      validate: isValidTeamInfo,
      onRevalidate: (info) => {
        if (!cancelled && isValidTeamInfo(info)) setTeamInfo(info);
      },
    })
      .then((r) => {
        if (!r.ok) {
          if (r.status === 404) throw new Error('Team not found');
          throw new Error(`HTTP error ${r.status}`);
        }
        return r.json();
      })
      .then((info) => {
        if (cancelled) return;
        if (info?.error || !isValidTeamInfo(info)) {
          setError(info?.error || 'Failed to load team data');
          setLoadingInfo(false);
          return;
        }
        setTeamInfo(info);
        setError(null);
        setLoadingInfo(false);
      })
      .catch((err) => {
        if (cancelled) return;
        console.error('Failed to load team info:', err);
        setError(err.message || 'Failed to load team data');
        setLoadingInfo(false);
      });

    return () => {
      cancelled = true;
    };
  }, [abbr]);

  useEffect(() => {
    let cancelled = false;

    cachedResponseFetch(`/api/nba/team/${abbr}/schedule`, {
      ttlMs: STANDINGS_TTL_MS,
      swr: true,
      onRevalidate: (sched) => {
        if (!cancelled && Array.isArray(sched)) setSchedule(sched);
      },
    })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP error ${r.status}`);
        return r.json();
      })
      .then((sched) => {
        if (cancelled) return;
        setSchedule(Array.isArray(sched) ? sched : []);
        setLoadingSchedule(false);
      })
      .catch((err) => {
        if (cancelled) return;
        console.error('Failed to load team schedule:', err);
        setLoadingSchedule(false);
      });

    return () => {
      cancelled = true;
    };
  }, [abbr]);

  useEffect(() => {
    let cancelled = false;

    cachedResponseFetch(`/api/nba/team/${abbr}/roster`, {
      force: rosterRetryCount > 0,
      ttlMs: STANDINGS_TTL_MS,
      swr: rosterRetryCount === 0,
      validate: isValidRoster,
      onRevalidate: (rost) => {
        if (!cancelled && isValidRoster(rost)) setRoster(rost);
      },
    })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP error ${r.status}`);
        return r.json();
      })
      .then((rost) => {
        if (cancelled) return;
        setRoster(Array.isArray(rost) ? rost : []);
        setRosterError(null);
        setLoadingRoster(false);
      })
      .catch((err) => {
        if (cancelled) return;
        console.error('Failed to load team roster:', err);
        setRosterError(err.message || 'Failed to load team roster');
        setLoadingRoster(false);
      });

    return () => {
      cancelled = true;
    };
  }, [abbr, rosterRetryCount]);

  const sortedRoster = useMemo(() => {
    return [...roster].sort((a, b) => {
      const aPpg = a?.ppg !== null && a?.ppg !== undefined ? Number(a.ppg) : -1;
      const bPpg = b?.ppg !== null && b?.ppg !== undefined ? Number(b.ppg) : -1;
      return bPpg - aPpg;
    });
  }, [roster]);

  if (error) {
    return (
      <main className="page-layout">
        <div className="page-content td-state-content">
          <div className="container">
            <div className="empty-state">
              <div className="empty-state-icon">❌</div>
              <p className="empty-state-text">{error}</p>
              <Link to="/nba/standings" className="back-link" style={{ marginTop: 24, display: 'inline-flex' }}>
                <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
                  <path d="M16 10H4M4 10L9 5M4 10L9 15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span>Back to Standings</span>
              </Link>
            </div>
          </div>
        </div>
      </main>
    );
  }

  if (loadingInfo || !teamInfo) {
    return (
      <main className="page-layout">
        <div className="page-content td-state-content">
          <div className="container">
            <LoadingState variant="team-detail" label="Loading team data..." />
          </div>
        </div>
      </main>
    );
  }

  const accentColor = teamInfo.color || '#e63946';
  const wins = teamInfo.wins || 0;
  const losses = teamInfo.losses || 0;
  const totalGames = wins + losses;
  const winPct = totalGames > 0 ? ((wins / totalGames) * 100).toFixed(1) : '0.0';

  const liveGames = schedule.filter((g) => g.status === 'LIVE');
  const completedGames = schedule
    .filter((g) => g.status === 'FINAL')
    .sort((a, b) => (b.isoDate || b.date || '').localeCompare(a.isoDate || a.date || ''));
  const upcomingGames = schedule
    .filter((g) => g.status !== 'FINAL' && g.status !== 'LIVE')
    .sort((a, b) => (a.isoDate || a.date || '').localeCompare(b.isoDate || b.date || ''));

  const allScheduleGames = [
    ...liveGames,
    ...(upcomingGames.length > 0 ? [upcomingGames[0]] : []),
    ...completedGames,
  ];

  const filteredSchedule =
    schedFilter === 'completed' ? completedGames :
    schedFilter === 'upcoming' ? upcomingGames :
    allScheduleGames;

  const recentResults = completedGames.slice(0, 10).map((g) => g.result);

  return (
    <main className="page-layout">
      {/* Team Header */}
      <section className="td-header" style={{ '--team-color': accentColor }}>
        <div className="td-header-bg" />
        <div className="container td-header-content">
          <Link to="/nba/standings" className="back-link" id="back-to-standings">
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
              <path d="M16 10H4M4 10L9 5M4 10L9 15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span>Back to Standings</span>
          </Link>

          <div className="td-team-identity">
            <div className="td-team-abbr" style={{ color: accentColor }}>{teamInfo.abbr}</div>
            <div className="td-team-info-block">
              <h1 className="td-team-name">
                {teamLogos[teamInfo.abbr] && (
                  <img
                    src={teamLogos[teamInfo.abbr]}
                    alt=""
                    className="td-team-logo"
                    onError={(e) => { e.currentTarget.style.display = 'none'; }}
                  />
                )}
                {teamInfo.name}
              </h1>
              <div className="td-team-meta">
                {teamInfo.conference && (
                  <span className="td-conf-badge">{teamInfo.conference} Conference</span>
                )}
                {teamInfo.rank ? (
                  <span className="td-rank-badge">#{teamInfo.rank} Seed</span>
                ) : null}
              </div>
            </div>
          </div>

          {/* Stats Row — Record + BFF Team Season Averages */}
          <div className="td-stats-row" id="team-stats-row">
            <div className="td-stat-card">
              <span className="td-stat-value" style={{ color: accentColor }}>{wins}</span>
              <span className="td-stat-label">Wins</span>
            </div>
            <div className="td-stat-card">
              <span className="td-stat-value">{losses}</span>
              <span className="td-stat-label">Losses</span>
            </div>
            <div className="td-stat-card">
              <span className="td-stat-value">{teamInfo.pct || '.000'}</span>
              <span className="td-stat-label">Win %</span>
            </div>
            <div className="td-stat-card">
              <span className="td-stat-value">{teamInfo.gb || '-'}</span>
              <span className="td-stat-label">GB</span>
            </div>
            <div className="td-stat-card">
              <span className={`td-stat-value ${teamInfo.streak?.startsWith('W') ? 'td-win' : 'td-loss'}`}>
                {teamInfo.streak || '-'}
              </span>
              <span className="td-stat-label">Streak</span>
            </div>
            <div className="td-stat-card">
              <span className="td-stat-value">{teamInfo.last10 || '-'}</span>
              <span className="td-stat-label">Last 10</span>
            </div>
            <div className="td-stat-card" id="team-stat-ppg">
              <span className="td-stat-value">{formatStat(teamInfo.ppg)}</span>
              <span className="td-stat-label">PPG</span>
            </div>
            <div className="td-stat-card" id="team-stat-opp-ppg">
              <span className="td-stat-value">{formatStat(teamInfo.oppPpg)}</span>
              <span className="td-stat-label">OPP PPG</span>
            </div>
            <div className="td-stat-card" id="team-stat-diff">
              <span
                className={`td-stat-value ${
                  teamInfo.diff > 0 ? 'td-win' : teamInfo.diff < 0 ? 'td-loss' : ''
                }`}
              >
                {formatDiff(teamInfo.diff)}
              </span>
              <span className="td-stat-label">DIFF</span>
            </div>
          </div>

          {/* Win percentage bar */}
          <div className="td-winbar-wrapper">
            <div className="td-winbar-labels">
              <span>{wins}W</span>
              <span>{winPct}%</span>
              <span>{losses}L</span>
            </div>
            <div className="td-winbar">
              <div
                className="td-winbar-fill"
                style={{ width: `${winPct}%`, background: accentColor }}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Content */}
      <section className="page-content">
        <div className="container">
          {/* Tabs */}
          <div className="td-tabs" id="team-detail-tabs">
            <button
              type="button"
              className={`td-tab ${activeTab === 'schedule' ? 'active' : ''}`}
              onClick={() => setActiveTab('schedule')}
              id="tab-schedule"
            >
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                <rect x="2" y="3" width="14" height="13" rx="2" stroke="currentColor" strokeWidth="1.5" />
                <line x1="2" y1="7" x2="16" y2="7" stroke="currentColor" strokeWidth="1.5" />
                <line x1="6" y1="1" x2="6" y2="5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                <line x1="12" y1="1" x2="12" y2="5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
              Schedule & Results
            </button>
            <button
              type="button"
              className={`td-tab ${activeTab === 'roster' ? 'active' : ''}`}
              onClick={() => setActiveTab('roster')}
              id="tab-roster"
            >
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                <circle cx="9" cy="5" r="3" stroke="currentColor" strokeWidth="1.5" />
                <path d="M3 16c0-3.3 2.7-6 6-6s6 2.7 6 6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
              {loadingRoster ? 'Players & Stats' : `Players & Stats (${sortedRoster.length})`}
            </button>
          </div>

          {/* Schedule Tab */}
          {activeTab === 'schedule' && (
            <div className="td-schedule animate-fade-in" id="schedule-panel">
              <div className="td-sched-filters">
                <button
                  type="button"
                  className={`td-sched-filter ${schedFilter === 'all' ? 'active' : ''}`}
                  onClick={() => setSchedFilter('all')}
                >
                  All ({allScheduleGames.length})
                </button>
                <button
                  type="button"
                  className={`td-sched-filter ${schedFilter === 'completed' ? 'active' : ''}`}
                  onClick={() => setSchedFilter('completed')}
                >
                  Completed ({completedGames.length})
                </button>
                <button
                  type="button"
                  className={`td-sched-filter ${schedFilter === 'upcoming' ? 'active' : ''}`}
                  onClick={() => setSchedFilter('upcoming')}
                >
                  Upcoming ({upcomingGames.length})
                </button>
              </div>

              {recentResults.length > 0 && (
                <div className="td-recent-form">
                  <span className="td-form-label">Recent Form</span>
                  <div className="td-form-pills">
                    {recentResults.map((r, i) => (
                      <span key={i} className={`td-form-pill ${r === 'W' ? 'win' : 'loss'}`}>{r}</span>
                    ))}
                  </div>
                </div>
              )}

              {loadingSchedule && schedule.length === 0 ? (
                <LoadingState variant="table" count={6} label="Loading team schedule..." />
              ) : filteredSchedule.length > 0 ? (
                <div className="td-games-list">
                  {filteredSchedule.map((game) => {
                    const isHome = game.homeAbbr === abbr;
                    const opponent = isHome ? game.away : game.home;
                    const oppAbbr = isHome ? game.awayAbbr : game.homeAbbr;
                    const teamScore = isHome ? game.homeScore : game.awayScore;
                    const oppScore = isHome ? game.awayScore : game.homeScore;

                    return (
                      <Link
                        to={`/nba/games/${game.id}`}
                        className="td-game-row"
                        key={game.id}
                        id={`team-game-${game.id}`}
                      >
                        <div className="td-game-date">
                          {game.status === 'UPCOMING'
                            ? formatDateTime(game, { includeWeekday: true })
                            : formatDate(game, { includeWeekday: true, includeYear: true })}
                        </div>
                        <div className="td-game-location">{isHome ? 'vs' : '@'}</div>
                        <div className="td-game-opponent">
                          <span className="td-opp-abbr">{oppAbbr}</span>
                          <span className="td-opp-name">
                            {teamLogos[oppAbbr] && (
                              <img
                                src={teamLogos[oppAbbr]}
                                alt=""
                                className="table-team-logo"
                                onError={(e) => { e.currentTarget.style.display = 'none'; }}
                              />
                            )}
                            {opponent}
                          </span>
                        </div>
                        {game.status === 'FINAL' ? (
                          <>
                            <div className="td-game-score">
                              <span className={game.result === 'W' ? 'td-win' : 'td-loss'}>{teamScore}</span>
                              <span className="td-score-sep">-</span>
                              <span>{oppScore}</span>
                            </div>
                            <div className={`td-game-result ${game.result === 'W' ? 'win' : 'loss'}`}>
                              {game.result}
                            </div>
                          </>
                        ) : game.status === 'LIVE' ? (
                          <>
                            <div className="td-game-score">
                              <span>{teamScore ?? '—'}</span>
                              <span className="td-score-sep">-</span>
                              <span>{oppScore ?? '—'}</span>
                            </div>
                            <div className="td-game-result live">LIVE</div>
                          </>
                        ) : (
                          <>
                            <div className="td-game-score">
                              <span className="td-upcoming-text">—</span>
                            </div>
                            <div className="td-game-result upcoming">TBD</div>
                          </>
                        )}
                        <div className="td-game-arena">{game.arena}</div>
                      </Link>
                    );
                  })}
                </div>
              ) : (
                <div className="empty-state">
                  <div className="empty-state-icon">📅</div>
                  <p className="empty-state-text">No games found</p>
                </div>
              )}
            </div>
          )}

          {/* Hydrated Roster & Season Stats Tab */}
          {activeTab === 'roster' && (
            <div className="td-roster animate-fade-in" id="roster-panel">
              {loadingRoster ? (
                <LoadingState variant="table" count={8} label="Loading team roster and season stats..." />
              ) : rosterError && roster.length === 0 ? (
                <div className="empty-state">
                  <div className="empty-state-icon">❌</div>
                  <p className="empty-state-text">{rosterError}</p>
                  <button
                    type="button"
                    className="back-link"
                    style={{ marginTop: 16 }}
                    onClick={() => {
                      setLoadingRoster(true);
                      setRosterError(null);
                      setRosterRetryCount((c) => c + 1);
                    }}
                  >
                    Retry
                  </button>
                </div>
              ) : sortedRoster.length > 0 ? (
                <div className="td-table-wrapper">
                  <table className="td-table" id="roster-table">
                    <thead>
                      <tr>
                        <th style={{ textAlign: 'center' }}>#</th>
                        <th style={{ textAlign: 'left' }}>Player</th>
                        <th>POS</th>
                        <th>PPG</th>
                        <th>RPG</th>
                        <th>APG</th>
                        <th>FG%</th>
                        <th>3P%</th>
                        <th>FT%</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sortedRoster.map((player, idx) => {
                        const rowKey = String(player.id || `${player.name}-${idx}`);
                        const isExpanded = expandedPlayerId === rowKey;
                        const expLabel = player.experience > 0
                          ? `${player.experience} yr${player.experience !== 1 ? 's' : ''}`
                          : 'R';

                        return (
                          <tr
                            key={rowKey}
                            className={`td-roster-row ${isExpanded ? 'is-expanded' : ''}`}
                            onClick={() => setExpandedPlayerId(isExpanded ? null : rowKey)}
                          >
                            <td style={{ textAlign: 'center' }}>
                              <span className="td-jersey" style={{ color: accentColor }}>{player.number || '—'}</span>
                            </td>
                            <td style={{ textAlign: 'left' }}>
                              <button
                                type="button"
                                className="td-player-toggle"
                                aria-expanded={isExpanded}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setExpandedPlayerId(isExpanded ? null : rowKey);
                                }}
                              >
                                <span className="td-player-name">{player.name}</span>
                              </button>
                              {isExpanded && (
                                <div className="td-player-bio-drawer" id={`player-bio-${rowKey}`}>
                                  <span>HT {player.height || '—'}</span>
                                  <span>WT {player.weight || '—'}</span>
                                  <span>AGE {player.age || '—'}</span>
                                  <span>EXP {expLabel}</span>
                                </div>
                              )}
                            </td>
                            <td>
                              <span className="td-pos-badge">{player.pos}</span>
                            </td>
                            <td className="td-stat-cell">{formatStat(player.ppg)}</td>
                            <td className="td-stat-cell">{formatStat(player.rpg)}</td>
                            <td className="td-stat-cell">{formatStat(player.apg)}</td>
                            <td className="td-stat-cell">{formatPct(player.fgPct)}</td>
                            <td className="td-stat-cell">{formatPct(player.fg3Pct)}</td>
                            <td className="td-stat-cell">{formatPct(player.ftPct)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="empty-state">
                  <div className="empty-state-icon">👥</div>
                  <p className="empty-state-text">No roster data available</p>
                </div>
              )}
            </div>
          )}
        </div>
      </section>
    </main>
  );
}

export default TeamDetail;
