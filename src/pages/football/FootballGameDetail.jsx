import { useState, useEffect, useCallback } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  cachedFetch,
  peekCachedFetch,
  isFinalStatus,
  LIVE_TTL_MS,
  UPCOMING_TTL_MS,
  FINAL_TTL_MS,
} from '../../utils/cache';
import PlayerModal from '../../components/PlayerModal';
import LoadingState from '../../components/LoadingState';
import { useLiveRatings } from '../../features/ratings';
import {
  FootballScorebugHero,
  FootballMatchStats,
  FootballLineups,
  FootballEventsTimeline,
} from '../../components/football';
import './Football.css';

function isLiveStatus(status) {
  const s = String(status || '').toUpperCase();
  return s === 'LIVE' || s === 'HT' || s === 'HALFTIME' || s === 'IN_PROGRESS' || s === 'IN PROGRESS';
}

function isUpcomingStatus(status) {
  const s = String(status || '').toUpperCase();
  return s === 'UPCOMING' || s === 'SCHEDULED' || s === 'PRE' || s === 'TIMED';
}

function hasXg(game) {
  const stats = game?.stats ?? game?.teamStats;
  if (!stats || typeof stats !== 'object') return false;
  const xg = stats.xG ?? stats.xg;
  return Boolean(xg && typeof xg === 'object' && xg.home !== null && xg.home !== undefined && xg.away !== null && xg.away !== undefined);
}

function hasMomentumField(game) {
  return Boolean(game && typeof game === 'object' && Array.isArray(game.momentum));
}

function getFootballDetailTtl(gameOrStatus) {
  const status = typeof gameOrStatus === 'object' ? gameOrStatus?.status : gameOrStatus;
  if (isFinalStatus(status)) {
    if (typeof gameOrStatus === 'object' && gameOrStatus && (!hasXg(gameOrStatus) || !hasMomentumField(gameOrStatus))) {
      return UPCOMING_TTL_MS;
    }
    return FINAL_TTL_MS;
  }
  if (isLiveStatus(status)) return LIVE_TTL_MS;
  return UPCOMING_TTL_MS;
}

function normalizeDetailPayload(payload) {
  if (!payload || typeof payload !== 'object') return null;
  return payload.game ? { ...payload.game, ...payload } : payload;
}

function FootballGameDetail() {
  const { gameId } = useParams();
  const detailUrl = gameId ? `/api/football/games/${encodeURIComponent(gameId)}` : null;
  const [game, setGame] = useState(() => (detailUrl ? normalizeDetailPayload(peekCachedFetch(detailUrl)) : null));
  const [loading, setLoading] = useState(() => !(detailUrl && normalizeDetailPayload(peekCachedFetch(detailUrl))));
  const [error, setError] = useState(null);
  const [retryToken, setRetryToken] = useState(0);
  const [activeTab, setActiveTab] = useState('overview');
  const [selectedPlayer, setSelectedPlayer] = useState(null);

  useEffect(() => {
    if (!gameId) return undefined;
    const controller = new AbortController();
    let cancelled = false;
    const url = `/api/football/games/${encodeURIComponent(gameId)}`;
    const seeded = normalizeDetailPayload(peekCachedFetch(url));
    const ttlMs = getFootballDetailTtl(seeded);

    const timer = setTimeout(() => {
      if (!cancelled) {
        if (seeded) {
          setGame(seeded);
          setLoading(false);
        } else {
          setLoading(true);
        }
        setError(null);
      }
    }, 0);

    cachedFetch(url, {
      force: retryToken > 0,
      ttlMs,
      swr: retryToken === 0,
      signal: controller.signal,
      onRevalidate: (fresh) => {
        if (cancelled) return;
        const resolved = normalizeDetailPayload(fresh);
        if (resolved) setGame(resolved);
      },
    })
      .then((payload) => {
        if (cancelled) return;
        const resolved = normalizeDetailPayload(payload);
        if (!resolved) {
          setError('Match not found.');
          setGame(null);
        } else {
          setGame(resolved);
          setError(null);
        }
      })
      .catch((err) => {
        if (cancelled || err?.name === 'AbortError') return;
        setError(err?.status === 404 ? 'This match could not be found.' : (err?.message || 'Unable to load match details.'));
        setGame(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, [gameId, retryToken]);

  const isLive = isLiveStatus(game?.status);
  const isUpcoming = game ? isUpcomingStatus(game.status) : false;

  // Run in parallel with match detail (no `&& game` waterfall!), gated off for UPCOMING
  const { ratings: liveRatings, lastDeltas } = useLiveRatings(gameId, {
    sport: 'football',
    isLive,
    isFinal: isFinalStatus(game?.status),
    enabled: Boolean(gameId && !isUpcoming),
  });

  const handleSelectPlayer = useCallback((player, teamName) => {
    setSelectedPlayer({ player, teamName });
  }, []);

  return (
    <main className="fb-page">
      <div className="container fb-main">
        <Link to="/football/games" className="fb-detail-back">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
            <polyline points="15 18 9 12 15 6" />
          </svg>
          <span>Back to Football Fixtures</span>
        </Link>

        {loading && !game ? (
          <LoadingState variant="detail" tone="football" label="Loading match center..." />
        ) : error ? (
          <div className="fb-card fb-empty-state">
            <h3>Unable to Load Match</h3>
            <p>{error}</p>
            <button
              type="button"
              className="fb-retry-btn"
              onClick={() => setRetryToken((t) => t + 1)}
            >
              Retry
            </button>
          </div>
        ) : game ? (
          <div className="fb-detail-content">
            <FootballScorebugHero game={game} showDetailLink={false} />

            <div className="fb-tabs-nav" role="tablist" aria-label="Match detail views">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'overview'}
                className={`fb-tab-btn ${activeTab === 'overview' ? 'is-active' : ''}`}
                id="fb-detail-tab-overview"
                onClick={() => setActiveTab('overview')}
              >
                Overview &amp; Stats
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'lineups'}
                className={`fb-tab-btn ${activeTab === 'lineups' ? 'is-active' : ''}`}
                id="fb-detail-tab-lineups"
                onClick={() => setActiveTab('lineups')}
              >
                Lineups &amp; Ratings
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'events'}
                className={`fb-tab-btn ${activeTab === 'events' ? 'is-active' : ''}`}
                id="fb-detail-tab-events"
                onClick={() => setActiveTab('events')}
              >
                Match Events
                {isLive && <span className="fb-live-dot" aria-hidden="true" />}
              </button>
            </div>

            {activeTab === 'overview' && (
              <FootballMatchStats game={game} stats={game.stats ?? game.teamStats} />
            )}

            {activeTab === 'lineups' && (
              <FootballLineups
                game={game}
                lineups={game.lineups}
                liveRatings={liveRatings}
                lastDeltas={lastDeltas}
                onSelectPlayer={handleSelectPlayer}
              />
            )}

            {activeTab === 'events' && (
              <FootballEventsTimeline game={game} events={game.events ?? game.timeline} />
            )}
          </div>
        ) : null}
      </div>

      {selectedPlayer && (
        <PlayerModal
          player={selectedPlayer.player}
          teamName={selectedPlayer.teamName}
          sport="football"
          gameId={gameId}
          matchStatus={game?.status}
          onClose={() => setSelectedPlayer(null)}
        />
      )}
    </main>
  );
}

export default FootballGameDetail;
