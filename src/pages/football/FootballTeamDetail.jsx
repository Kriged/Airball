import { useState, useEffect } from 'react';
import { useParams, useLocation, Link } from 'react-router-dom';
import { FootballCrest } from '../../components/football';
import LoadingState from '../../components/LoadingState';
import { RatingBadge } from '../../features/ratings';
import { cachedResponseFetch, peekCachedFetch, STANDINGS_TTL_MS } from '../../utils/cache';
import { useTimezone } from '../../context/useTimezone';
import '../nba/TeamDetail.css';
import './Football.css';

function formatSignedNumber(val) {
  if (val === null || val === undefined || val === '' || Number.isNaN(Number(val))) return '—';
  const num = Number(val);
  return num > 0 ? `+${num}` : String(num);
}

function formatXg(val) {
  if (val === null || val === undefined || val === '' || Number.isNaN(Number(val))) return '—';
  return Number(val).toFixed(1);
}

function normalizeFixtureStatus(rawStatus) {
  const s = String(rawStatus || '').toUpperCase();
  if (s === 'FINAL' || s === 'FT' || s === 'AET' || s === 'PEN' || s === 'FINISHED') return 'FINAL';
  if (s === 'LIVE' || s === 'HT' || s === 'IN_PLAY' || s.startsWith('LIVE')) return 'LIVE';
  return 'UPCOMING';
}

function normalizeFormList(form) {
  if (Array.isArray(form)) {
    return form
      .map((item) => {
        const val = item && typeof item === 'object' ? (item.result ?? item.outcome ?? item.value ?? '') : item;
        const s = String(val || '').trim().toUpperCase();
        if (s === 'W' || s === 'WIN') return 'W';
        if (s === 'D' || s === 'DRAW' || s === 'TIE') return 'D';
        if (s === 'L' || s === 'LOSS' || s === 'LOSE') return 'L';
        return null;
      })
      .filter(Boolean)
      .slice(-5);
  }
  if (typeof form === 'string') {
    return form.replace(/[^WDLwdl]/g, '').toUpperCase().split('').slice(-5);
  }
  return [];
}

function FootballTeamDetail() {
  const { teamSlug } = useParams();
  const slug = String(teamSlug || '').trim().toLowerCase();
  return <FootballTeamDetailContent key={slug} slug={slug} />;
}

function FootballTeamDetailContent({ slug }) {
  const location = useLocation();
  const { formatDate, formatDateTime } = useTimezone();

  const teamUrl = `/api/football/teams/${encodeURIComponent(slug)}`;
  const [payload, setPayload] = useState(() => peekCachedFetch(teamUrl));
  const [loading, setLoading] = useState(() => !peekCachedFetch(teamUrl));
  const [error, setError] = useState(null);
  const [activeTab, setActiveTab] = useState('squad');

  const cameFromEurope = location.state?.from === 'europe';
  const backTo = cameFromEurope ? '/football/europe' : '/football/domestic';
  const backLabel = cameFromEurope ? 'Back to Europe' : 'Back to Domestic';

  useEffect(() => {
    let cancelled = false;

    cachedResponseFetch(teamUrl, {
      ttlMs: STANDINGS_TTL_MS,
      swr: true,
      onRevalidate: (fresh) => {
        if (!cancelled && fresh && typeof fresh === 'object' && !fresh.error) {
          setPayload(fresh);
        }
      },
    })
      .then((res) => {
        if (!res.ok) {
          if (res.status === 404) throw new Error('Club not found');
          throw new Error(`HTTP error ${res.status}`);
        }
        return res.json();
      })
      .then((data) => {
        if (cancelled) return;
        if (!data || typeof data !== 'object' || data.error) {
          throw new Error(data?.error || 'Failed to load club data');
        }
        setPayload(data);
        setError(null);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        console.error('Failed to load football club detail:', err);
        setError(err.message || 'Unable to load club data right now.');
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [teamUrl]);

  if (error) {
    return (
      <main className="page-layout">
        <div className="page-content" style={{ paddingTop: 'calc(var(--nav-height) + 60px)' }}>
          <div className="container">
            <div className="empty-state" role="alert">
              <div className="empty-state-icon" aria-hidden="true">❌</div>
              <p className="empty-state-text">{error}</p>
              <Link to="/football/domestic" className="back-link" style={{ marginTop: 24, display: 'inline-flex' }}>
                <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                  <path d="M16 10H4M4 10L9 5M4 10L9 15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span>Back to Domestic</span>
              </Link>
            </div>
          </div>
        </div>
      </main>
    );
  }

  if (loading || !payload) {
    return (
      <main className="page-layout">
        <div className="page-content" style={{ paddingTop: 'calc(var(--nav-height) + 60px)' }}>
          <div className="container">
            <LoadingState variant="team-detail" tone="football" label="Loading club overview..." />
          </div>
        </div>
      </main>
    );
  }

  const team = payload.team || {};
  const standings = payload.standings || null;
  const europeStandings = payload.europeStandings || null;
  const squad = Array.isArray(payload.squad) ? payload.squad : [];
  const schedule = Array.isArray(payload.schedule) ? payload.schedule : [];

  const accentColor = team.color || '#408a71';
  const teamName = team.name || team.teamName || slug;
  const teamAbbr = String(team.abbr || teamName.slice(0, 3)).toUpperCase();
  const leagueLabel = team.leagueName || team.league || standings?.league || '';
  const country = team.country || '';
  const stadium = team.stadium || team.venue || '';
  const manager = team.manager || team.coach || '';

  const rank = standings?.pos ?? standings?.rank ?? standings?.position ?? team.rank ?? null;
  const mp = standings?.mp ?? standings?.played ?? 0;
  const wins = standings?.w ?? standings?.wins ?? 0;
  const draws = standings?.d ?? standings?.draws ?? 0;
  const losses = standings?.l ?? standings?.losses ?? 0;
  const gd = standings?.gd ?? standings?.goalDiff ?? (
    standings?.gf !== undefined && standings?.ga !== undefined
      ? Number(standings.gf) - Number(standings.ga)
      : null
  );
  const pts = standings?.pts ?? standings?.points ?? null;
  const formList = normalizeFormList(standings?.form);

  const europeCompLabel =
    europeStandings?.competition ||
    europeStandings?.leagueName ||
    europeStandings?.league ||
    europeStandings?.abbr ||
    '';
  const europePos = europeStandings?.pos ?? europeStandings?.rank ?? europeStandings?.position ?? null;
  const europePts = europeStandings?.pts ?? europeStandings?.points ?? null;

  return (
    <main className="page-layout fb-team-detail-page">
      <section className="td-header" style={{ '--team-color': accentColor }}>
        <div className="td-header-bg" />
        <div className="container td-header-content">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
            <Link to={backTo} className="back-link" id="football-team-back-link" style={{ marginBottom: 0 }}>
              <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                <path d="M16 10H4M4 10L9 5M4 10L9 15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span>{backLabel}</span>
            </Link>

            <span
              id="football-team-preview-pill"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                padding: '5px 12px',
                borderRadius: '9999px',
                background: '#091413',
                border: '1px solid #285a48',
                color: '#b0e4cc',
                fontSize: '0.72rem',
                fontWeight: 700,
                letterSpacing: '0.02em',
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  width: '7px',
                  height: '7px',
                  borderRadius: '50%',
                  background: '#408a71',
                  flexShrink: 0,
                }}
              />
              Team Hub Preview — Full design coming soon
            </span>
          </div>

          <div className="td-team-identity" style={{ marginTop: '20px' }}>
            <FootballCrest abbr={teamAbbr} name={teamName} color={accentColor} size="lg" />
            <div className="td-team-info-block">
              <h1 className="td-team-name">{teamName}</h1>
              <div className="td-team-meta">
                {leagueLabel && <span className="td-conf-badge">{leagueLabel}</span>}
                {country && <span className="td-conf-badge">{country}</span>}
                {stadium && <span className="td-conf-badge">{stadium}</span>}
                {manager && <span className="td-conf-badge">Manager: {manager}</span>}
                {europeCompLabel && (
                  <span
                    className="td-rank-badge"
                    style={{
                      background: '#091413',
                      borderColor: '#285a48',
                      color: '#b0e4cc',
                    }}
                  >
                    ⭐ {europeCompLabel}
                    {europePos !== null ? ` • #${europePos}` : ''}
                    {europePts !== null ? ` • ${europePts} Pts` : ''}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="td-stats-row" id="football-team-kpis">
            <div className="td-stat-card">
              <span className="td-stat-value" style={{ color: '#b0e4cc' }}>
                {rank !== null ? `#${rank}` : '—'}
              </span>
              <span className="td-stat-label">Rank</span>
            </div>
            <div className="td-stat-card">
              <span className="td-stat-value">{standings ? mp : '—'}</span>
              <span className="td-stat-label">MP</span>
            </div>
            <div className="td-stat-card">
              <span className="td-stat-value">
                {standings ? `${wins}-${draws}-${losses}` : '—'}
              </span>
              <span className="td-stat-label">W-D-L</span>
            </div>
            <div className="td-stat-card">
              <span
                className="td-stat-value"
                style={{
                  color: gd !== null && Number(gd) > 0 ? '#b0e4cc' : undefined,
                }}
              >
                {formatSignedNumber(gd)}
              </span>
              <span className="td-stat-label">GD</span>
            </div>
            <div className="td-stat-card">
              <span className="td-stat-value" style={{ color: '#ffffff' }}>
                {pts !== null ? pts : '—'}
              </span>
              <span className="td-stat-label">Pts</span>
            </div>
            {formList.length > 0 && (
              <div className="td-stat-card" id="football-team-form-card">
                <div className="fb-form-list" style={{ justifyContent: 'center' }}>
                  {formList.map((res, idx) => (
                    <span
                      key={`team-form-${idx}`}
                      className={`fb-form-badge ${res === 'W' ? 'is-win' : res === 'L' ? 'is-loss' : 'is-draw'}`}
                      aria-label={res === 'W' ? 'Win' : res === 'D' ? 'Draw' : 'Loss'}
                    >
                      {res}
                    </span>
                  ))}
                </div>
                <span className="td-stat-label">Form</span>
              </div>
            )}
          </div>
        </div>
      </section>

      <section className="page-content">
        <div className="container">
          <div className="td-tabs" id="football-team-tabs">
            <button
              type="button"
              className={`td-tab ${activeTab === 'squad' ? 'active' : ''}`}
              onClick={() => setActiveTab('squad')}
              id="football-tab-squad"
            >
              Squad & Ratings ({squad.length})
            </button>
            <button
              type="button"
              className={`td-tab ${activeTab === 'fixtures' ? 'active' : ''}`}
              onClick={() => setActiveTab('fixtures')}
              id="football-tab-fixtures"
            >
              Fixtures ({schedule.length})
            </button>
          </div>

          {activeTab === 'squad' && (
            <div className="animate-fade-in" id="football-squad-panel">
              {squad.length > 0 ? (
                <div className="td-table-wrapper">
                  <table className="td-table" id="football-squad-table">
                    <thead>
                      <tr>
                        <th style={{ textAlign: 'center', width: '56px' }}>#</th>
                        <th style={{ textAlign: 'left' }}>Name</th>
                        <th style={{ textAlign: 'center' }}>Pos</th>
                        <th>Age</th>
                        <th>App</th>
                        <th>G</th>
                        <th>A</th>
                        <th>xG</th>
                        <th style={{ textAlign: 'center' }}>CIR</th>
                      </tr>
                    </thead>
                    <tbody>
                      {squad.map((player, idx) => {
                        const ratingVal =
                          player.rating ?? player.cir ?? player.cirRating ?? player.seasonRating ?? null;
                        const hasParticipated =
                          player.hasParticipated ??
                          player.has_participated ??
                          (ratingVal !== null && ratingVal !== undefined);
                        const rowKey = player.id || `${player.name}-${idx}`;
                        return (
                          <tr key={rowKey}>
                            <td style={{ textAlign: 'center' }}>
                              <span className="td-jersey" style={{ color: '#b0e4cc' }}>
                                {player.number ?? player.shirtNumber ?? '—'}
                              </span>
                            </td>
                            <td style={{ textAlign: 'left' }}>
                              <span className="td-player-name">{player.name}</span>
                            </td>
                            <td style={{ textAlign: 'center' }}>
                              <span className="td-pos-badge">{player.pos || player.position || '—'}</span>
                            </td>
                            <td className="td-stat-cell">{player.age ?? '—'}</td>
                            <td className="td-stat-cell">{player.apps ?? player.appearances ?? '—'}</td>
                            <td className="td-stat-cell">{player.goals ?? player.g ?? 0}</td>
                            <td className="td-stat-cell">{player.assists ?? player.a ?? 0}</td>
                            <td className="td-stat-cell">{formatXg(player.xg ?? player.xG)}</td>
                            <td style={{ textAlign: 'center' }}>
                              <RatingBadge
                                rating={ratingVal}
                                delta={player.delta ?? player.lastDelta ?? null}
                                hasParticipated={hasParticipated}
                                isProvisional={player.isProvisional ?? player.is_provisional ?? false}
                                minutesPlayed={player.minutesPlayed ?? player.minutes_played ?? player.minutes ?? null}
                                zScore={player.zScore ?? player.z_score ?? null}
                                breakdown={player.breakdown ?? null}
                                playerName={player.name}
                                sport="football"
                                size="sm"
                              />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="empty-state">
                  <div className="empty-state-icon">👥</div>
                  <p className="empty-state-text">No squad data available yet.</p>
                </div>
              )}
            </div>
          )}

          {activeTab === 'fixtures' && (
            <div className="animate-fade-in" id="football-fixtures-panel">
              {schedule.length > 0 ? (
                <div className="td-games-list">
                  {schedule.map((game) => {
                    const homeSlug = String(game.homeSlug || '').toLowerCase();
                    const homeName = game.home || game.homeTeam || game.homeName || '';
                    const awayName = game.away || game.awayTeam || game.awayName || '';
                    const isHome =
                      typeof game.isHome === 'boolean'
                        ? game.isHome
                        : (homeSlug ? homeSlug === slug : homeName.toLowerCase() === teamName.toLowerCase());
                    const oppName = game.opponent || (isHome ? awayName : homeName);
                    const oppAbbr = String(
                      game.opponentAbbr || (isHome ? game.awayAbbr : game.homeAbbr) || oppName.slice(0, 3)
                    ).toUpperCase();
                    const oppColor = game.opponentColor || (isHome ? game.awayColor : game.homeColor) || '#285a48';
                    const teamScore = isHome ? game.homeScore : game.awayScore;
                    const oppScore = isHome ? game.awayScore : game.homeScore;
                    const statusCategory = normalizeFixtureStatus(game.status);

                    let resultChar = game.result || null;
                    if (!resultChar && statusCategory === 'FINAL' && teamScore !== undefined && oppScore !== undefined) {
                      if (Number(teamScore) > Number(oppScore)) resultChar = 'W';
                      else if (Number(teamScore) < Number(oppScore)) resultChar = 'L';
                      else resultChar = 'D';
                    }

                    const resultClass =
                      resultChar === 'W'
                        ? 'win'
                        : resultChar === 'L'
                          ? 'loss'
                          : 'upcoming';

                    return (
                      <Link
                        to={`/football/games/${game.id}`}
                        className="td-game-row"
                        key={game.id}
                        id={`football-team-game-${game.id}`}
                      >
                        <div className="td-game-date fb-td-game-date">
                          {statusCategory === 'UPCOMING'
                            ? formatDateTime(game.isoDate || game.kickoff || game, { includeWeekday: true })
                            : formatDate(game.isoDate || game.kickoff || game, { includeWeekday: true })}
                        </div>
                        <div className="td-game-location">{isHome ? 'vs' : '@'}</div>
                        <div className="td-game-opponent">
                          <FootballCrest abbr={oppAbbr} name={oppName} color={oppColor} size="sm" />
                          <span className="td-opp-name">{oppName}</span>
                        </div>
                        {statusCategory === 'FINAL' || statusCategory === 'LIVE' ? (
                          <>
                            <div className="td-game-score">
                              <span>{teamScore ?? '—'}</span>
                              <span className="td-score-sep">-</span>
                              <span>{oppScore ?? '—'}</span>
                            </div>
                            <div
                              className={`td-game-result ${statusCategory === 'LIVE' ? 'live' : resultClass}`}
                              style={
                                statusCategory === 'LIVE'
                                  ? { background: '#285a48', borderColor: '#408a71', color: '#b0e4cc' }
                                  : undefined
                              }
                            >
                              {statusCategory === 'LIVE' ? 'LIVE' : (resultChar || 'FT')}
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="td-game-score">
                              <span style={{ color: '#737373' }}>—</span>
                            </div>
                            <div className="td-game-result upcoming" style={{ width: 'auto', padding: '2px 8px' }}>
                              TBD
                            </div>
                          </>
                        )}
                        <div className="td-game-arena">{game.venue || game.stadium || game.competition || ''}</div>
                      </Link>
                    );
                  })}
                </div>
              ) : (
                <div className="empty-state">
                  <div className="empty-state-icon">📅</div>
                  <p className="empty-state-text">No fixtures scheduled.</p>
                </div>
              )}
            </div>
          )}
        </div>
      </section>
    </main>
  );
}

export default FootballTeamDetail;
