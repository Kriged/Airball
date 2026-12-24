import { useState, useEffect, useMemo } from 'react';
import { useParams, Link } from 'react-router-dom';
import * as teamLogoUtils from '../../utils/useTeamLogos';
import NFLDriveTracker from '../../components/NFLDriveTracker';
import { NFLYardsAndStats, NFLBoxScore, NFLScoringDrives } from '../../components/nfl';
import { useTimezone } from '../../context/useTimezone';
import {
  cachedResponseFetch,
  peekCachedFetch,
  isFinalStatus,
  LIVE_TTL_MS,
  UPCOMING_TTL_MS,
  STANDINGS_TTL_MS,
  FINAL_TTL_MS,
} from '../../utils/cache';
import { useLiveRatings } from '../../features/ratings';
import LoadingState from '../../components/LoadingState';
import './NFL.css';

const { useTeamLogos } = teamLogoUtils;
const optimizeLogoUrl =
  typeof teamLogoUtils.optimizeLogoUrl === 'function'
    ? teamLogoUtils.optimizeLogoUrl
    : (url) => url;

function getNflDetailTtl(status) {
  const upper = String(status || '').toUpperCase();
  if (isFinalStatus(upper)) return FINAL_TTL_MS;
  if (upper === 'LIVE' || upper === 'IN_PROGRESS' || upper === 'HALFTIME') return LIVE_TTL_MS;
  return UPCOMING_TTL_MS;
}

function findNflGameSeed(gameId) {
  const detail = peekCachedFetch(`/api/nfl/games/${gameId}`);
  if (detail && typeof detail === 'object' && !detail.error) return detail;
  const mc = peekCachedFetch('/api/nfl/games/matchcenter');
  if (mc && typeof mc === 'object') {
    const pools = [mc.live, mc.recent, mc.upcoming, mc.games];
    for (const pool of pools) {
      if (!Array.isArray(pool)) continue;
      const found = pool.find((g) => String(g?.id) === String(gameId));
      if (found) return found;
    }
  }
  const todayList = peekCachedFetch('/api/nfl/games/today');
  if (Array.isArray(todayList)) {
    const found = todayList.find((g) => String(g?.id) === String(gameId));
    if (found) return found;
  }
  return null;
}

function hasUsableBoxScore(bs) {
  if (!bs || typeof bs !== 'object') return false;
  const checkSide = (side) => {
    if (!side) return false;
    if (Array.isArray(side)) return side.length > 0;
    if (typeof side === 'object') {
      return Object.values(side).some((v) => Array.isArray(v) && v.length > 0);
    }
    return false;
  };
  return Boolean(
    checkSide(bs.away) ||
      checkSide(bs.home) ||
      (Array.isArray(bs.players) && bs.players.length > 0) ||
      (Array.isArray(bs.teams) && bs.teams.length > 0)
  );
}

function NFLGameDetail() {
  const { formatTime, formatDate, formatDateTime } = useTimezone();
  const { gameId } = useParams();
  const [gameResult, setGameResult] = useState(() => {
    const seeded = findNflGameSeed(gameId);
    return seeded ? { gameId, game: seeded } : { gameId: null, game: null };
  });
  const [seasonInfoResult, setSeasonInfoResult] = useState(() => {
    const seeded = findNflGameSeed(gameId);
    const away = seeded?.awayAbbr ? peekCachedFetch(`/api/nfl/team/${encodeURIComponent(seeded.awayAbbr)}/info`) : null;
    const home = seeded?.homeAbbr ? peekCachedFetch(`/api/nfl/team/${encodeURIComponent(seeded.homeAbbr)}/info`) : null;
    return away || home ? { gameId, data: { away, home } } : { gameId: null, data: null };
  });
  const [activeTab, setActiveTab] = useState('tabOverview');

  const teamLogos = useTeamLogos('nfl');

  const loading = gameResult.gameId !== gameId;
  const game = gameResult.gameId === gameId ? gameResult.game : null;
  const teamSeasonInfo = seasonInfoResult.gameId === gameId ? seasonInfoResult.data : null;
  const gameStatusUpper = String(game?.status || '').toUpperCase();

  const { ratings: liveRatings, lastDeltas } = useLiveRatings(gameId, {
    sport: 'nfl',
    isLive: gameStatusUpper === 'LIVE',
    isFinal: isFinalStatus(gameStatusUpper),
    enabled: Boolean(gameId && gameStatusUpper !== 'UPCOMING'),
  });

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    const seeded = findNflGameSeed(gameId);
    const initialTtl = getNflDetailTtl(seeded?.status);

    cachedResponseFetch(`/api/nfl/games/${gameId}`, {
      ttlMs: initialTtl,
      signal: controller.signal,
    })
      .then((r) => (r.ok ? r.json() : null))
      .then(async (d) => {
        if (cancelled) return;
        if (!d || d.error) {
          setGameResult({ gameId, game: null });
          return;
        }
        const status = String(d.status || '').toUpperCase();
        if (status !== 'UPCOMING' && !hasUsableBoxScore(d.boxScore)) {
          try {
            const freshRes = await cachedResponseFetch(`/api/nfl/games/${gameId}`, {
              force: true,
              ttlMs: getNflDetailTtl(status),
              signal: controller.signal,
            });
            const freshData = freshRes.ok ? await freshRes.json() : null;
            if (!cancelled) {
              setGameResult({
                gameId,
                game: freshData && !freshData.error ? freshData : d,
              });
            }
            return;
          } catch {
            // Fall back to initial payload if forced refetch fails
          }
        }
        if (!cancelled) {
          setGameResult({ gameId, game: d });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setGameResult({ gameId, game: null });
        }
      });

    // If away/home abbreviations are already known from cache, fetch team info in parallel with game detail
    if (seeded?.awayAbbr || seeded?.homeAbbr) {
      Promise.all([
        seeded.awayAbbr
          ? cachedResponseFetch(`/api/nfl/team/${encodeURIComponent(seeded.awayAbbr)}/info`, { ttlMs: STANDINGS_TTL_MS, signal: controller.signal })
              .then((r) => (r.ok ? r.json() : null))
              .catch(() => null)
          : Promise.resolve(null),
        seeded.homeAbbr
          ? cachedResponseFetch(`/api/nfl/team/${encodeURIComponent(seeded.homeAbbr)}/info`, { ttlMs: STANDINGS_TTL_MS, signal: controller.signal })
              .then((r) => (r.ok ? r.json() : null))
              .catch(() => null)
          : Promise.resolve(null),
      ]).then(([away, home]) => {
        if (!cancelled && (away || home)) {
          setSeasonInfoResult({ gameId, data: { away, home } });
        }
      });
    }

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [gameId]);

  const awayAbbr = game?.awayAbbr || '';
  const homeAbbr = game?.homeAbbr || '';

  useEffect(() => {
    if (!game || (!awayAbbr && !homeAbbr)) return undefined;
    if (seasonInfoResult.gameId === gameId && seasonInfoResult.data) return undefined;

    let cancelled = false;
    Promise.all([
      awayAbbr
        ? cachedResponseFetch(`/api/nfl/team/${encodeURIComponent(awayAbbr)}/info`, { ttlMs: STANDINGS_TTL_MS })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null)
        : Promise.resolve(null),
      homeAbbr
        ? cachedResponseFetch(`/api/nfl/team/${encodeURIComponent(homeAbbr)}/info`, { ttlMs: STANDINGS_TTL_MS })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null)
        : Promise.resolve(null),
    ]).then(([away, home]) => {
      if (!cancelled) {
        setSeasonInfoResult({ gameId, data: { away, home } });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [game, gameId, awayAbbr, homeAbbr, seasonInfoResult.gameId, seasonInfoResult.data]);

  // NFLYardsAndStats renders NFLDriveTracker internally when currentDrive is set;
  // omit currentDrive here so the standalone tracker above the tabs is not duplicated.
  const yardsGame = useMemo(() => {
    if (!game) return null;
    return game.currentDrive ? { ...game, currentDrive: null } : game;
  }, [game]);

  if (loading) {
    return (
      <main className="page-layout">
        <section className="page-content"><div className="container">
          <LoadingState variant="detail" label="Loading game details..." />
        </div></section>
      </main>
    );
  }

  if (!game) {
    return (
      <main className="page-layout">
        <section className="page-content"><div className="container">
          <div className="empty-state">
            <div className="empty-state-icon">❌</div>
            <p className="empty-state-text">Game not found</p>
            <Link to="/nfl/games" style={{ color: 'var(--court-accent)', marginTop: '12px', display: 'inline-block' }}>← Back to NFL Games</Link>
          </div>
        </div></section>
      </main>
    );
  }

  return (
    <main className="page-layout">
      {/* Scoreboard Hero */}
      <section className="nfl-game-detail-hero">
        <div className="container">
          <Link to="/nfl/games" className="nfl-detail-back-link">
            ← Back to NFL Games
          </Link>
          <div className="nfl-detail-matchup-grid">
            <div className="nfl-detail-team-block">
              {teamLogos[game.awayAbbr] && (
                <div style={{ marginBottom: '8px' }}>
                  <img src={optimizeLogoUrl(teamLogos[game.awayAbbr])} alt="" decoding="async" className="nfl-detail-team-logo" style={{ width: '44px', height: '44px', objectFit: 'contain' }} onError={(e) => e.currentTarget.style.display = 'none'} />
                </div>
              )}
              <div className="nfl-detail-team-abbr">{game.awayAbbr}</div>
              <div className="nfl-detail-team-name">{game.away}</div>
              <div className={`nfl-detail-team-score ${game.awayScore > game.homeScore ? 'leader' : ''}`}>
                {game.awayScore}
              </div>
            </div>
            <div className="nfl-detail-status-block">
              <span className={`game-status ${game.status.toLowerCase()} nfl-detail-status-badge`}>{game.status}</span>
              <div style={{ fontSize: '0.75rem', color: 'var(--court-text-muted)', marginTop: '6px' }}>
                {game.status === 'UPCOMING' ? formatTime(game, { includeDay: true }) : game.quarter}
              </div>
            </div>
            <div className="nfl-detail-team-block">
              {teamLogos[game.homeAbbr] && (
                <div style={{ marginBottom: '8px' }}>
                  <img src={optimizeLogoUrl(teamLogos[game.homeAbbr])} alt="" decoding="async" className="nfl-detail-team-logo" style={{ width: '44px', height: '44px', objectFit: 'contain' }} onError={(e) => e.currentTarget.style.display = 'none'} />
                </div>
              )}
              <div className="nfl-detail-team-abbr">{game.homeAbbr}</div>
              <div className="nfl-detail-team-name">{game.home}</div>
              <div className={`nfl-detail-team-score ${game.homeScore > game.awayScore ? 'leader' : ''}`}>
                {game.homeScore}
              </div>
            </div>
          </div>
          <div style={{ textAlign: 'center', fontSize: '0.75rem', color: 'var(--court-text-muted)', marginTop: '8px' }}>
            {game.arena} • {game.status === 'UPCOMING' ? formatDateTime(game, { includeWeekday: true, includeYear: true }) : formatDate(game, { includeWeekday: true, includeYear: true })}
          </div>
        </div>
      </section>

      {/* Game Detail Content */}
      <section className="page-content">
        <div className="container nfl-game-detail-container">
          <NFLDriveTracker drive={game.currentDrive} game={game} />

          {/* Quarter Line Score */}
          {game.status !== 'UPCOMING' && game.lineScore && game.lineScore.length > 0 && (
            <div>
              <h2 className="section-title" style={{ fontSize: '1.2rem' }}>Line Score</h2>
              <div className="data-table-wrapper">
                <table className="nfl-line-score data-table" style={{ marginBottom: 0 }}>
                  <thead>
                    <tr>
                      <th style={{ textAlign: 'left' }}>Team</th>
                      {game.lineScore[0]?.periods?.map((_, i) => (
                        <th key={i}>Q{i + 1}</th>
                      ))}
                      <th>T</th>
                    </tr>
                  </thead>
                  <tbody>
                    {game.lineScore.map(team => (
                      <tr key={team.abbr}>
                        <td className="team-name-cell">
                          {teamLogos[team.abbr] && <img src={optimizeLogoUrl(teamLogos[team.abbr])} alt="" decoding="async" className="table-team-logo" onError={(e) => e.currentTarget.style.display = 'none'} />}
                          {team.abbr}
                        </td>
                        {(team.periods || []).map((score, i) => (
                          <td key={i}>{score}</td>
                        ))}
                        <td className="total-cell">{(team.periods || []).reduce((a, b) => a + (Number(b) || 0), 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Match Center Tabs */}
          <div className="center-tabs-nav" role="tablist" aria-label="NFL game details">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'tabOverview'}
              aria-controls="nfl-detail-panel-overview"
              id="nfl-detail-tab-overview"
              className={`center-tab-btn ${activeTab === 'tabOverview' ? 'active' : ''}`}
              onClick={() => setActiveTab('tabOverview')}
            >
              <span>Team Yards &amp; Efficiency</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'tabBoxScore'}
              aria-controls="nfl-detail-panel-boxscore"
              id="nfl-detail-tab-boxscore"
              className={`center-tab-btn ${activeTab === 'tabBoxScore' ? 'active' : ''}`}
              onClick={() => setActiveTab('tabBoxScore')}
            >
              <span>Player Box Score</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'tabDrives'}
              aria-controls="nfl-detail-panel-drives"
              id="nfl-detail-tab-drives"
              className={`center-tab-btn ${activeTab === 'tabDrives' ? 'active' : ''}`}
              onClick={() => setActiveTab('tabDrives')}
            >
              <span>Scoring &amp; Drives</span>
            </button>
          </div>

          {activeTab === 'tabOverview' && (
            <div role="tabpanel" id="nfl-detail-panel-overview" aria-labelledby="nfl-detail-tab-overview">
              <NFLYardsAndStats
                game={yardsGame}
                teamStats={game.teamStats}
                teamSeasonInfo={teamSeasonInfo}
                teamLogos={teamLogos}
                detailLoading={Boolean((awayAbbr || homeAbbr) && seasonInfoResult.gameId !== gameId)}
              />
            </div>
          )}

          {activeTab === 'tabBoxScore' && (
            <div role="tabpanel" id="nfl-detail-panel-boxscore" aria-labelledby="nfl-detail-tab-boxscore">
              <NFLBoxScore
                game={game}
                boxScore={game.boxScore}
                detailLoading={false}
                liveRatings={liveRatings}
                lastDeltas={lastDeltas}
              />
            </div>
          )}

          {activeTab === 'tabDrives' && (
            <div role="tabpanel" id="nfl-detail-panel-drives" aria-labelledby="nfl-detail-tab-drives">
              <NFLScoringDrives game={game} />
            </div>
          )}
        </div>
      </section>
    </main>
  );
}

export default NFLGameDetail;
