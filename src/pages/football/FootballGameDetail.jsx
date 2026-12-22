import { useState, useEffect, useCallback } from 'react';
import { Link, useParams } from 'react-router-dom';
import { cachedFetch } from '../../utils/cache';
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

function FootballGameDetail() {
  const { gameId } = useParams();
  const [game, setGame] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [retryToken, setRetryToken] = useState(0);
  const [activeTab, setActiveTab] = useState('overview');
  const [selectedPlayer, setSelectedPlayer] = useState(null);

  useEffect(() => {
    if (!gameId) return undefined;
    let cancelled = false;

    const timer = setTimeout(() => {
      if (!cancelled) {
        setLoading(true);
        setError(null);
      }
    }, 0);

    cachedFetch(`/api/football/games/${encodeURIComponent(gameId)}`, { force: retryToken > 0 })
      .then((payload) => {
        if (cancelled) return;
        const resolved = payload?.game ? { ...payload.game, ...payload } : payload;
        if (!resolved || typeof resolved !== 'object') {
          setError('Match not found.');
          setGame(null);
        } else {
          setGame(resolved);
          setError(null);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err?.status === 404 ? 'This match could not be found.' : (err?.message || 'Unable to load match details.'));
        setGame(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [gameId, retryToken]);

  const isLive = isLiveStatus(game?.status);

  const { ratings: liveRatings, lastDeltas } = useLiveRatings(gameId, {
    sport: 'football',
    isLive,
    enabled: Boolean(gameId && game),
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
          onClose={() => setSelectedPlayer(null)}
        />
      )}
    </main>
  );
}

export default FootballGameDetail;
