import { useState, useEffect, useRef, useCallback, Fragment } from 'react';
import {
  cachedFetch,
  getCached,
  setCached,
  peekCachedFetch,
  prefetchCachedFetch,
  isFinalStatus,
  LIVE_TTL_MS,
  UPCOMING_TTL_MS,
  STANDINGS_TTL_MS,
  FINAL_TTL_MS,
} from '../../utils/cache';
import { courtAudio } from '../../utils/audio';
import { useSportPolling } from '../../utils/polling';
import { useStreamDelay } from '../../utils/streamDelay';
import { useTeamLogos } from '../../utils/useTeamLogos';
import ScorebugHero from '../../components/ScorebugHero';
import ShotChart from '../../components/ShotChart';
import Lineups from '../../components/Lineups';
import FourFactors from '../../components/FourFactors';
import TopPerformers from '../../components/TopPerformers';
import MiniStandings from '../../components/MiniStandings';
import PlayerModal from '../../components/PlayerModal';
import LoadingState, { LoadingSpinner } from '../../components/LoadingState';
import { useTimezone } from '../../context/useTimezone';
import {
  useLiveRatings,
  RatingBadge,
  mergePlayerRating,
  mergeRosterRatings,
} from '../../features/ratings';
import './Home.css';

const hasBoxScoreData = (boxScore) =>
  Boolean(boxScore && ((boxScore.home?.length || 0) > 0 || (boxScore.away?.length || 0) > 0));

const hasNonEmptyArray = (arr) => Array.isArray(arr) && arr.length > 0;

function mergeGamesList(prevGames, incomingGames) {
  if (!Array.isArray(incomingGames)) return prevGames;
  const prevById = new Map(
    (Array.isArray(prevGames) ? prevGames : []).map((g) => [g.id, g])
  );

  return incomingGames.map((incoming) => {
    const existing = prevById.get(incoming.id);
    if (!existing) return incoming;

    return {
      ...existing,
      ...incoming,
      boxScore: hasBoxScoreData(incoming.boxScore)
        ? incoming.boxScore
        : (hasBoxScoreData(existing.boxScore) ? existing.boxScore : incoming.boxScore),
      shots: hasNonEmptyArray(incoming.shots)
        ? incoming.shots
        : (hasNonEmptyArray(existing.shots) ? existing.shots : incoming.shots),
      homeQuarters: hasNonEmptyArray(incoming.homeQuarters)
        ? incoming.homeQuarters
        : existing.homeQuarters,
      awayQuarters: hasNonEmptyArray(incoming.awayQuarters)
        ? incoming.awayQuarters
        : existing.awayQuarters,
      homeOvertime: incoming.homeOvertime || existing.homeOvertime || 0,
      awayOvertime: incoming.awayOvertime || existing.awayOvertime || 0,
    };
  });
}

function formatPbpQuarter(q) {
  const num = Number(q);
  if (!Number.isFinite(num) || num <= 0) return '—';
  if (num > 4) return num === 5 ? 'OT' : `OT${num - 4}`;
  return `Q${num}`;
}

function hydrateGameFromCache(game) {
  if (!game || !game.id) return game;
  const id = game.id;
  const cachedGame = peekCachedFetch(`/api/games/${id}`);
  const cachedBox = peekCachedFetch(`/api/games/${id}/boxscore`);
  const cachedShots = peekCachedFetch(`/api/games/${id}/shots`);
  const next = { ...game };
  if (cachedGame && typeof cachedGame === 'object') {
    if (hasNonEmptyArray(cachedGame.homeQuarters)) next.homeQuarters = cachedGame.homeQuarters;
    if (hasNonEmptyArray(cachedGame.awayQuarters)) next.awayQuarters = cachedGame.awayQuarters;
    if (typeof cachedGame.homeOvertime === 'number' && cachedGame.homeOvertime > 0) next.homeOvertime = cachedGame.homeOvertime;
    if (typeof cachedGame.awayOvertime === 'number' && cachedGame.awayOvertime > 0) next.awayOvertime = cachedGame.awayOvertime;
  }
  if (hasBoxScoreData(cachedBox) && !hasBoxScoreData(next.boxScore)) {
    next.boxScore = cachedBox;
  }
  if (hasNonEmptyArray(cachedShots) && !hasNonEmptyArray(next.shots)) {
    next.shots = cachedShots;
  }
  return next;
}

function getGameDetailTtl(status) {
  const upper = String(status || '').toUpperCase();
  if (isFinalStatus(upper)) return FINAL_TTL_MS;
  if (upper === 'LIVE' || upper === 'HALFTIME' || upper === 'IN_PROGRESS') return LIVE_TTL_MS;
  return UPCOMING_TTL_MS;
}

function Home() {
  const { timezone, formatTime, dateCarouselLabels, getDateForFilter } = useTimezone();
  const [dateFilter, setDateFilter] = useState('TODAY');
  const getDateString = useCallback((filter) => {
    let offset = 0;
    if (filter === 'YESTERDAY') offset = -1;
    else if (filter === 'TOMORROW') offset = 1;
    return getDateForFilter ? getDateForFilter(offset) : '';
  }, [getDateForFilter]);

  const cacheKey = `today_games_${dateFilter}_${timezone}`;
  const initialDateStr = getDateString(dateFilter);
  const initialGamesUrl = `/api/games/today?date=${initialDateStr}&tz=${encodeURIComponent(timezone)}`;
  const [games, setGames] = useState(() => {
    const cached = getCached(cacheKey, 30000);
    if (cached && Array.isArray(cached.data)) return cached.data.map(hydrateGameFromCache);
    const persisted = peekCachedFetch(initialGamesUrl);
    return Array.isArray(persisted) ? persisted.map(hydrateGameFromCache) : [];
  });
  const [activeGameId, setActiveGameId] = useState(() => games[0]?.id || null);
  const [activeTab, setActiveTab] = useState('tabShotChart');
  const [quickFilter, setQuickFilter] = useState('ALL');
  const [pbpFilter, setPbpFilter] = useState('ALL');
  const [boxScoreTeam, setBoxScoreTeam] = useState('HOME');
  const [liveStandings, setLiveStandings] = useState(() => peekCachedFetch('/api/standings'));
  const [standingsLoading, setStandingsLoading] = useState(() => !peekCachedFetch('/api/standings'));
  const [selectedPlayer, setSelectedPlayer] = useState(null);
  const [playerModalTeam, setPlayerModalTeam] = useState('');
  const [scoreFlashing, setScoreFlashing] = useState(false);
  const [antiSpoilerDelay, setAntiSpoilerDelay] = useStreamDelay();

  // Play-by-play state scoped by gameId so stale plays never render across switches
  const [pbpState, setPbpState] = useState(() => {
    const firstId = games[0]?.id || null;
    const cachedPbp = firstId ? peekCachedFetch(`/api/games/${firstId}/playbyplay`) : null;
    return { gameId: firstId, items: Array.isArray(cachedPbp) ? cachedPbp : [] };
  });
  const [detailLoadedGameId, setDetailLoadedGameId] = useState(null);
  const [livePollState, setLivePollState] = useState({ gameId: null, tick: 0 });

  // Team logos from TheSportsDB (fetched once per session)
  const teamLogos = useTeamLogos('nba');

  const activeGame = games.find((g) => g.id === activeGameId) || games[0] || null;
  const activeStatusUpper = String(activeGame?.status || '').toUpperCase();
  const hasLiveGame = games.some((g) => g.status === 'LIVE');
  const pbpList = activeGameId && pbpState.gameId === activeGameId ? pbpState.items : [];

  const { ratings: liveRatings, lastDeltas } = useLiveRatings(activeGameId, {
    sport: 'nba',
    isLive: activeStatusUpper === 'LIVE',
    isFinal: isFinalStatus(activeStatusUpper),
    enabled: Boolean(activeGameId && activeStatusUpper !== 'UPCOMING'),
  });

  const activeGameIdRef = useRef(activeGameId);
  const activeGameStatusRef = useRef(activeGame?.status ?? null);
  const hasLiveGameRef = useRef(hasLiveGame);
  const hasPolledOnceRef = useRef(false);
  const lastDetailFetchAtRef = useRef(0);
  const prefetchedGamesRef = useRef(new Set());

  useEffect(() => {
    activeGameIdRef.current = activeGameId;
    activeGameStatusRef.current = activeGame?.status ?? null;
    hasLiveGameRef.current = hasLiveGame;
  }, [activeGameId, activeGame?.status, hasLiveGame]);

  const prefetchGameDetails = useCallback((game) => {
    if (!game || !game.id) return;
    const statusUpper = String(game.status || '').toUpperCase();
    if (statusUpper === 'UPCOMING') return;
    const key = `${game.id}:${statusUpper}`;
    if (prefetchedGamesRef.current.has(key)) return;
    prefetchedGamesRef.current.add(key);

    const ttlMs = getGameDetailTtl(statusUpper);
    prefetchCachedFetch(`/api/games/${game.id}`, { ttlMs });
    prefetchCachedFetch(`/api/games/${game.id}/boxscore`, { ttlMs });
    prefetchCachedFetch(`/api/games/${game.id}/playbyplay`, { ttlMs });
    prefetchCachedFetch(`/api/games/${game.id}/shots`, { ttlMs });
  }, []);

  const selectGame = (nextId) => {
    if (nextId !== activeGameId) {
      activeGameIdRef.current = nextId;
      const cachedPbp = peekCachedFetch(`/api/games/${nextId}/playbyplay`);
      setPbpState({ gameId: nextId, items: Array.isArray(cachedPbp) ? cachedPbp : [] });
      setGames((prev) =>
        prev.map((g) => (g.id === nextId ? hydrateGameFromCache(g) : g))
      );
      setPbpFilter('ALL');
      setScoreFlashing(false);
    }
    setActiveGameId(nextId);
  };

  const fetchGames = useCallback(() => {
    const ds = getDateString(dateFilter);
    const url = `/api/games/today?date=${ds}&tz=${encodeURIComponent(timezone)}`;
    const isPast = dateFilter === 'YESTERDAY';
    const isFuture = dateFilter === 'TOMORROW';
    const ttlMs = isPast ? FINAL_TTL_MS : (isFuture ? UPCOMING_TTL_MS : LIVE_TTL_MS);
    const shouldForce = hasPolledOnceRef.current && !isPast && !isFuture && hasLiveGameRef.current;
    return cachedFetch(url, { force: shouldForce, ttlMs });
  }, [dateFilter, getDateString, timezone]);

  // Fetch games using sport-aware polling hook (15s live / 900s idle)
  const { loading: gamesPollingLoading } = useSportPolling(
    fetchGames,
    {
      sport: 'nba',
      isLive: hasLiveGame,
      retryOnEmpty: true,
      delaySeconds: antiSpoilerDelay,
      onData: (data) => {
        if (!Array.isArray(data)) return;
        setGames((prev) => mergeGamesList(prev, data).map(hydrateGameFromCache));
        setCached(cacheKey, data);
        if (data.length > 0) {
          const currentActiveId = activeGameIdRef.current;
          const nextActiveId = currentActiveId && data.some((g) => g.id === currentActiveId)
            ? currentActiveId
            : data[0].id;
          const nextActiveGame = data.find((g) => g.id === nextActiveId);
          const wasLive = activeGameStatusRef.current === 'LIVE';
          const shouldRefreshDetail =
            hasPolledOnceRef.current &&
            nextActiveId === currentActiveId &&
            (nextActiveGame?.status === 'LIVE' || wasLive) &&
            (Date.now() - lastDetailFetchAtRef.current >= 1000);

          hasPolledOnceRef.current = true;
          activeGameIdRef.current = nextActiveId;
          activeGameStatusRef.current = nextActiveGame?.status ?? null;
          if (nextActiveId !== currentActiveId) {
            const cachedPbp = peekCachedFetch(`/api/games/${nextActiveId}/playbyplay`);
            setPbpState({ gameId: nextActiveId, items: Array.isArray(cachedPbp) ? cachedPbp : [] });
            setPbpFilter('ALL');
          }
          setActiveGameId(nextActiveId);

          if (shouldRefreshDetail) {
            setLivePollState((prev) => ({ gameId: nextActiveId, tick: prev.tick + 1 }));
          }

          // Eagerly prefetch up to 2 other LIVE/FINAL games so switching feels 0ms instant
          const candidates = data
            .filter((g) => g.id !== nextActiveId && String(g.status || '').toUpperCase() !== 'UPCOMING')
            .sort((a, b) => (a.status === 'LIVE' ? 0 : 1) - (b.status === 'LIVE' ? 0 : 1))
            .slice(0, 2);
          candidates.forEach(prefetchGameDetails);
        } else {
          hasPolledOnceRef.current = true;
          activeGameIdRef.current = null;
          activeGameStatusRef.current = null;
          setActiveGameId(null);
          setPbpState({ gameId: null, items: [] });
        }
      },
    }
  );

  // Fetch Standings
  useEffect(() => {
    let cancelled = false;
    cachedFetch('/api/standings', {
      ttlMs: STANDINGS_TTL_MS,
      swr: true,
      onRevalidate: (fresh) => {
        if (!cancelled && fresh) setLiveStandings(fresh);
      },
    })
      .then((data) => data || null)
      .then((d) => {
        if (!cancelled && d) setLiveStandings(d);
      })
      .catch(() => { })
      .finally(() => {
        if (!cancelled) setStandingsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Fetch Play-by-play, Boxscore, and Shots independently (no Promise.all blocking!)
  useEffect(() => {
    if (!activeGameId) {
      return;
    }
    const controller = new AbortController();
    let cancelled = false;
    const requestedGameId = activeGameId;
    const statusUpper = String(activeGameStatusRef.current || '').toUpperCase();
    const isActiveLive = statusUpper === 'LIVE';
    const isForcedLiveRefresh =
      isActiveLive &&
      livePollState.gameId === requestedGameId &&
      livePollState.tick > 0;
    const detailTtl = getGameDetailTtl(statusUpper);
    lastDetailFetchAtRef.current = Date.now();
    const fetchOpts = {
      force: isForcedLiveRefresh,
      ttlMs: detailTtl,
      signal: controller.signal,
    };

    const applyGameUpdates = (updates) => {
      if (cancelled || Object.keys(updates).length === 0) return;
      setGames((prev) =>
        prev.map((g) => (g.id === requestedGameId ? { ...g, ...updates } : g))
      );
    };

    const gameReq = cachedFetch(`/api/games/${requestedGameId}`, fetchOpts)
      .then((gameRes) => {
        if (cancelled || !gameRes || typeof gameRes !== 'object') return;
        const updates = {};
        if (Array.isArray(gameRes.homeQuarters) && gameRes.homeQuarters.length > 0) {
          updates.homeQuarters = gameRes.homeQuarters;
        }
        if (Array.isArray(gameRes.awayQuarters) && gameRes.awayQuarters.length > 0) {
          updates.awayQuarters = gameRes.awayQuarters;
        }
        if (typeof gameRes.homeOvertime === 'number' && gameRes.homeOvertime > 0) {
          updates.homeOvertime = gameRes.homeOvertime;
        }
        if (typeof gameRes.awayOvertime === 'number' && gameRes.awayOvertime > 0) {
          updates.awayOvertime = gameRes.awayOvertime;
        }
        applyGameUpdates(updates);
      })
      .catch(() => null);

    const pbpReq = cachedFetch(`/api/games/${requestedGameId}/playbyplay`, fetchOpts)
      .then((pbpRes) => {
        if (!cancelled && Array.isArray(pbpRes)) {
          setPbpState({ gameId: requestedGameId, items: pbpRes });
        }
      })
      .catch(() => null);

    const boxReq = cachedFetch(`/api/games/${requestedGameId}/boxscore`, fetchOpts)
      .then((boxRes) => {
        if (!cancelled && boxRes && (boxRes.home?.length > 0 || boxRes.away?.length > 0)) {
          applyGameUpdates({ boxScore: boxRes });
        }
      })
      .catch(() => null);

    const shotsReq = cachedFetch(`/api/games/${requestedGameId}/shots`, fetchOpts)
      .then((shotsRes) => {
        if (!cancelled && Array.isArray(shotsRes) && shotsRes.length > 0) {
          applyGameUpdates({ shots: shotsRes });
        }
      })
      .catch(() => null);

    Promise.allSettled([gameReq, pbpReq, boxReq, shotsReq]).then(() => {
      if (!cancelled) setDetailLoadedGameId(requestedGameId);
    });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [activeGameId, livePollState]);

  // Flash & chime audio when real live scores change
  const prevScoresRef = useRef({ gameId: null, home: null, away: null });
  const flashTimersRef = useRef({ start: null, clear: null, reset: null });
  const activeGameIdentity = activeGame?.id ?? null;
  const activeHomeScore = activeGame?.homeScore;
  const activeAwayScore = activeGame?.awayScore;
  const activeStatus = activeGame?.status;

  useEffect(() => {
    const timers = flashTimersRef.current;
    return () => {
      if (timers.start) clearTimeout(timers.start);
      if (timers.clear) clearTimeout(timers.clear);
      if (timers.reset) clearTimeout(timers.reset);
    };
  }, []);

  useEffect(() => {
    const timers = flashTimersRef.current;
    if (!activeGameIdentity || activeStatus !== 'LIVE') {
      prevScoresRef.current = { gameId: activeGameIdentity, home: null, away: null };
      if (timers.start) {
        clearTimeout(timers.start);
        timers.start = null;
      }
      if (timers.clear) {
        clearTimeout(timers.clear);
        timers.clear = null;
      }
      if (timers.reset) clearTimeout(timers.reset);
      timers.reset = setTimeout(() => {
        setScoreFlashing(false);
        timers.reset = null;
      }, 0);
      return;
    }

    const prev = prevScoresRef.current;
    const sameGame = prev.gameId === activeGameIdentity;

    if (!sameGame) {
      if (timers.start) {
        clearTimeout(timers.start);
        timers.start = null;
      }
      if (timers.clear) {
        clearTimeout(timers.clear);
        timers.clear = null;
      }
      if (timers.reset) clearTimeout(timers.reset);
      timers.reset = setTimeout(() => {
        setScoreFlashing(false);
        timers.reset = null;
      }, 0);
    } else if (prev.home !== null && prev.away !== null) {
      if (activeHomeScore > prev.home || activeAwayScore > prev.away) {
        if (timers.start) clearTimeout(timers.start);
        if (timers.clear) clearTimeout(timers.clear);
        if (timers.reset) {
          clearTimeout(timers.reset);
          timers.reset = null;
        }

        timers.start = setTimeout(() => {
          setScoreFlashing(true);
          timers.start = null;
        }, 0);
        const ptsDiff = (activeHomeScore - prev.home) || (activeAwayScore - prev.away);
        if (ptsDiff === 3) courtAudio.play('three');
        else courtAudio.play('swish');
        timers.clear = setTimeout(() => {
          setScoreFlashing(false);
          timers.clear = null;
        }, 800);
      }
    }

    prevScoresRef.current = {
      gameId: activeGameIdentity,
      home: activeHomeScore,
      away: activeAwayScore,
    };
  }, [activeGameIdentity, activeHomeScore, activeAwayScore, activeStatus]);

  // Filter games for carousel
  const isGamesInitialLoading = gamesPollingLoading && games.length === 0;
  const isGameDetailLoading = Boolean(activeGameId) && detailLoadedGameId !== activeGameId;
  const filteredGames = games.filter((g) => {
    if (quickFilter === 'LIVE') return g.status === 'LIVE';
    if (quickFilter === 'FINAL') return g.status === 'FINAL';
    if (quickFilter === 'UPCOMING') return g.status === 'UPCOMING';
    if (quickFilter === 'EAST') return g.awayConference === 'EAST' || g.homeConference === 'EAST';
    if (quickFilter === 'WEST') return g.awayConference === 'WEST' || g.homeConference === 'WEST';
    return true;
  });

  const latestPlay = activeGameId ? pbpList[0] : undefined;

  // Merge live CIR ratings onto boxscore rosters
  const mergedHomeRoster = mergeRosterRatings(activeGame?.boxScore?.home || [], liveRatings);
  const mergedAwayRoster = mergeRosterRatings(activeGame?.boxScore?.away || [], liveRatings);

  // Derive active boxscore roster from merged data
  const rawRoster = boxScoreTeam === 'HOME' ? mergedHomeRoster : mergedAwayRoster;

  const hasStarters = rawRoster.some((p) => p.starter);
  const starters = hasStarters ? rawRoster.filter((p) => p.starter) : rawRoster.slice(0, 5);
  const bench = hasStarters ? rawRoster.filter((p) => !p.starter) : rawRoster.slice(5);

  // Derive full player pool from merged boxscore players so the basketball court
  // picks the highest-rated player in each of the 5 positions (PG, SG, SF, PF, C)
  const allGamePlayers = activeGame
    ? [
        ...mergedHomeRoster.map((p) => ({ ...p, team: activeGame.homeAbbr, color: activeGame.homeColor })),
        ...mergedAwayRoster.map((p) => ({ ...p, team: activeGame.awayAbbr, color: activeGame.awayColor })),
      ]
    : [];

  const handlePlayerClick = (p, teamName) => {
    setSelectedPlayer(p);
    setPlayerModalTeam(teamName || (boxScoreTeam === 'HOME' ? activeGame?.home : activeGame?.away));
  };

  const activeTeamName = boxScoreTeam === 'HOME' ? activeGame?.home : activeGame?.away;
  const boxScoreSections = [
    { title: 'Starters', players: starters },
    { title: 'Bench Reserves', players: bench },
  ].filter((section) => section.players.length > 0);

  const renderBoxScoreRow = (p, idx) => {
    const pm = typeof p.pm === 'number' ? p.pm : null;

    return (
      <tr
        key={p.id || `${p.name}-${idx}`}
        onClick={() => handlePlayerClick(p, activeTeamName)}
      >
        <td className="boxscore-player-cell">
          <span className="boxscore-player-name">{p.name}</span>
          <span className="boxscore-player-pos">#{p.num || '—'} {p.pos ? `• ${p.pos}` : ''}</span>
        </td>
        <td>
          <RatingBadge
            ratingData={p}
            playerName={p.name}
            lastDelta={lastDeltas[p.id]}
            sport="basketball"
            size="sm"
          />
        </td>
        <td>{p.min || '0:00'}</td>
        <td style={{ fontWeight: 800, color: '#FFFFFF' }}>{p.pts ?? 0}</td>
        <td>{p.reb ?? 0}</td>
        <td>{p.ast ?? 0}</td>
        <td>{p.stl ?? 0}</td>
        <td>{p.blk ?? 0}</td>
        <td>{p.fgm ?? 0}-{p.fga ?? 0}</td>
        <td>{p.threePm ?? p.fg3m ?? 0}-{p.threePa ?? p.fg3a ?? 0}</td>
        <td>{p.ftm ?? 0}-{p.fta ?? 0}</td>
        <td style={{ color: '#FFB800' }}>{p.pf ?? 0}</td>
        <td style={{ fontWeight: 800, paddingRight: 12, color: pm !== null ? (pm >= 0 ? '#00E676' : '#FF3B30') : 'var(--court-text-muted)' }}>
          {pm !== null ? (pm >= 0 ? `+${pm}` : pm) : '—'}
        </td>
      </tr>
    );
  };

  const hasPbpOvertime = pbpList.some((item) => Number(item.q) > 4);
  const pbpQuarterFilters = ['ALL', ...(hasPbpOvertime ? ['OT'] : []), '4', '3', '2', '1'];

  return (
    <main className="home-page">
      {/* Sub-Nav Filter & Date Bar */}
      <nav className="court-subnav">
        <div className="container court-subnav-inner">
          {/* Date Selector */}
          <div className="date-carousel">
            <button
              className={`date-btn ${dateFilter === 'YESTERDAY' ? 'active' : ''}`}
              onClick={() => setDateFilter('YESTERDAY')}
            >
              <span>Yesterday</span>
              {dateCarouselLabels?.yesterday && (
                <span className="date-btn-sub">({dateCarouselLabels.yesterday})</span>
              )}
            </button>
            <button
              className={`date-btn ${dateFilter === 'TODAY' ? 'active' : ''}`}
              onClick={() => setDateFilter('TODAY')}
            >
              <span className="live-pulse-dot" />
              <span>TODAY</span>
              {dateCarouselLabels?.today && (
                <span className="date-btn-sub">({dateCarouselLabels.today})</span>
              )}
            </button>
            <button
              className={`date-btn ${dateFilter === 'TOMORROW' ? 'active' : ''}`}
              onClick={() => setDateFilter('TOMORROW')}
            >
              <span>Tomorrow</span>
              {dateCarouselLabels?.tomorrow && (
                <span className="date-btn-sub">({dateCarouselLabels.tomorrow})</span>
              )}
            </button>
          </div>

          {/* Quick Filter Pills */}
          <div className="filter-pills">
            <button
              className={`filter-pill ${quickFilter === 'ALL' ? 'active' : ''}`}
              onClick={() => setQuickFilter('ALL')}
            >
              All ({games.length})
            </button>
            <button
              className={`filter-pill ${quickFilter === 'FINAL' ? 'active' : ''}`}
              onClick={() => setQuickFilter('FINAL')}
              id="nba-filter-recent-results"
            >
              Recent Results ({games.filter((g) => g.status === 'FINAL').length})
            </button>
            <button
              className={`filter-pill ${quickFilter === 'UPCOMING' ? 'active' : ''}`}
              onClick={() => setQuickFilter('UPCOMING')}
              id="nba-filter-upcoming-games"
            >
              Upcoming Games ({games.filter((g) => g.status === 'UPCOMING').length})
            </button>
            <button
              className={`filter-pill ${quickFilter === 'LIVE' ? 'active' : ''}`}
              onClick={() => setQuickFilter('LIVE')}
            >
              Live ({games.filter((g) => g.status === 'LIVE').length})
            </button>
            <button
              className={`filter-pill ${quickFilter === 'EAST' ? 'active' : ''}`}
              onClick={() => setQuickFilter('EAST')}
            >
              Eastern
            </button>
            <button
              className={`filter-pill ${quickFilter === 'WEST' ? 'active' : ''}`}
              onClick={() => setQuickFilter('WEST')}
            >
              Western
            </button>
          </div>
        </div>
      </nav>

      {/* Scoreboard Matchups Carousel Bar */}
      <section className="scoreboard-bar">
        <div className="container">
          <div className="scoreboard-bar-header">
            <span style={{ fontWeight: 800, color: 'var(--court-text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              NBA Regular Season • Matchups
            </span>
            <span style={{ color: 'var(--court-text-muted)', fontSize: '0.7rem' }}>
              Select a game to enter live Match Center
            </span>
          </div>

          <div className="scoreboard-list">
            {isGamesInitialLoading ? (
              <LoadingState
                variant="card-strip"
                count={4}
                showLabel={false}
                label="Loading NBA games..."
              />
            ) : filteredGames.length > 0 ? (
              filteredGames.map((g) => {
                const isActive = g.id === activeGameId;
                const isGameLive = g.status === 'LIVE';

                return (
                  <div
                    key={g.id}
                    className={`match-card ${isActive ? 'active' : ''}`}
                    onClick={() => selectGame(g.id)}
                    onMouseEnter={() => prefetchGameDetails(g)}
                    onFocus={() => prefetchGameDetails(g)}
                    id={`match-card-${g.id}`}
                  >
                    <div className="match-card-top">
                      <span>{g.awayConference || 'EAST'} vs {g.homeConference || 'WEST'}</span>
                      {isGameLive ? (
                        <span style={{ display: 'flex', alignItems: 'center', gap: 4, color: '#FF6B6B' }}>
                          <span className="live-pulse-dot" style={{ width: 5, height: 5, background: '#FF3B30' }} />
                          <span>{g.time || 'Q4'}</span>
                        </span>
                      ) : (
                        <span style={{ color: g.status === 'FINAL' ? 'var(--court-text-muted)' : '#FFB800' }}>
                          {g.status === 'FINAL' ? 'FINAL' : (formatTime(g, { includeDay: true }) || 'Upcoming')}
                        </span>
                      )}
                    </div>

                    {/* Away Team */}
                    <div className="match-card-row">
                      <div className="match-card-team">
                        {(g.awayLogo || teamLogos[g.awayAbbr]) ? (
                          <img
                            src={g.awayLogo || teamLogos[g.awayAbbr]}
                            alt={g.awayAbbr}
                            className="match-card-logo"
                            onError={(e) => { e.currentTarget.style.display = 'none'; }}
                          />
                        ) : (
                          <span className="match-card-abbr">{g.awayAbbr}</span>
                        )}
                        <span className="match-card-team-name">
                          {g.away}
                        </span>
                      </div>
                      <span className={`match-card-score ${g.awayScore > g.homeScore && g.status !== 'UPCOMING' ? 'winner' : ''}`}>
                        {g.status === 'UPCOMING' ? '—' : g.awayScore}
                      </span>
                    </div>

                    {/* Home Team */}
                    <div className="match-card-row">
                      <div className="match-card-team">
                        {(g.homeLogo || teamLogos[g.homeAbbr]) ? (
                          <img
                            src={g.homeLogo || teamLogos[g.homeAbbr]}
                            alt={g.homeAbbr}
                            className="match-card-logo"
                            onError={(e) => { e.currentTarget.style.display = 'none'; }}
                          />
                        ) : (
                          <span className="match-card-abbr">{g.homeAbbr}</span>
                        )}
                        <span className="match-card-team-name">
                          {g.home}
                        </span>
                      </div>
                      <span className={`match-card-score ${g.homeScore > g.awayScore && g.status !== 'UPCOMING' ? 'winner' : ''}`}>
                        {g.status === 'UPCOMING' ? '—' : g.homeScore}
                      </span>
                    </div>
                  </div>
                );
              })
            ) : (
              <div style={{ padding: '24px 16px', color: 'var(--court-text-muted)', fontSize: '0.85rem' }}>
                No NBA games scheduled for this filter. Games will populate live as the season begins.
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Main Workspace (Match Center 8 Cols / Sidebar 4 Cols) */}
      <section className="match-center-main container">
        <div className="match-center-grid">
          {/* Left 8 Columns */}
          <div className="match-center-left">
            {/* Broadcast Overlay Hero Scorebug */}
            {activeGame ? (
              <ScorebugHero
                game={activeGame}
                latestPlay={latestPlay}
                scoreFlashing={scoreFlashing}
                awayLogo={activeGame.awayLogo || teamLogos[activeGame.awayAbbr]}
                homeLogo={activeGame.homeLogo || teamLogos[activeGame.homeAbbr]}
              />
            ) : isGamesInitialLoading ? (
              <div style={{ marginBottom: 20 }}>
                <LoadingState
                  variant="detail"
                  label="Loading NBA match center..."
                />
              </div>
            ) : (
              <div className="glass-panel" style={{ padding: '48px 24px', textAlign: 'center', marginBottom: 20 }}>
                <h2 style={{ fontSize: '1.25rem', fontWeight: 800, marginBottom: 8 }}>Airball Match Center</h2>
                <p style={{ color: 'var(--court-text-muted)', fontSize: '0.85rem' }}>
                  No games currently active. Matchups, live trackers, and shot charts will activate at game time.
                </p>
              </div>
            )}

            {/* Match Center Navigation Tabs */}
            <div className="center-tabs-nav">
              <button
                className={`center-tab-btn ${activeTab === 'tabShotChart' ? 'active' : ''}`}
                onClick={() => setActiveTab('tabShotChart')}
                id="tab-shot-chart"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 3v18M3 12h18" />
                </svg>
                <span>Shot Chart &amp; Heatmap</span>
              </button>

              <button
                className={`center-tab-btn ${activeTab === 'tabBoxScore' ? 'active' : ''}`}
                onClick={() => setActiveTab('tabBoxScore')}
                id="tab-box-score"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <rect x="3" y="3" width="18" height="18" rx="2" />
                  <line x1="3" y1="9" x2="21" y2="9" />
                  <line x1="9" y1="21" x2="9" y2="9" />
                </svg>
                <span>Box Score (+/-)</span>
              </button>

              <button
                className={`center-tab-btn ${activeTab === 'tabPBP' ? 'active' : ''}`}
                onClick={() => setActiveTab('tabPBP')}
                id="tab-pbp"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                <span>Play-by-Play</span>
                {activeGame?.status === 'LIVE' && (
                  <span className="live-pulse-dot" style={{ width: 6, height: 6, background: '#00E676' }} />
                )}
              </button>

              <button
                className={`center-tab-btn ${activeTab === 'tabLineups' ? 'active' : ''}`}
                onClick={() => setActiveTab('tabLineups')}
                id="tab-lineups"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
                </svg>
                <span>Lineups &amp; On-Court</span>
              </button>

              <button
                className={`center-tab-btn ${activeTab === 'tabAdvanced' ? 'active' : ''}`}
                onClick={() => setActiveTab('tabAdvanced')}
                id="tab-advanced"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M7 12l3-3 3 3 4-4M8 21l4-4 4 4M3 4h18M4 4h16v12a1 1 0 01-1 1H5a1 1 0 01-1-1V4z" />
                </svg>
                <span>Four Factors &amp; Metrics</span>
              </button>
            </div>

            {/* TAB 1: SHOT CHART */}
            {activeTab === 'tabShotChart' && activeGame && (
              (activeGame.shots?.length || 0) === 0 && isGameDetailLoading ? (
                <LoadingState variant="inline" label="Loading shot chart..." />
              ) : (
                <ShotChart
                  homeName={activeGame.home}
                  awayName={activeGame.away}
                  homeAbbr={activeGame.homeAbbr}
                  awayAbbr={activeGame.awayAbbr}
                  shots={activeGame.shots || []}
                />
              )
            )}

            {/* TAB 2: BOX SCORE */}
            {activeTab === 'tabBoxScore' && (
              <div className="boxscore-view-wrapper">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                  <div className="boxscore-team-toggle">
                    <button
                      className={`boxscore-team-btn ${boxScoreTeam === 'HOME' ? 'active' : ''}`}
                      onClick={() => setBoxScoreTeam('HOME')}
                    >
                      {activeGame?.home || 'Home'} Box Score
                    </button>
                    <button
                      className={`boxscore-team-btn ${boxScoreTeam === 'AWAY' ? 'active' : ''}`}
                      onClick={() => setBoxScoreTeam('AWAY')}
                    >
                      {activeGame?.away || 'Away'} Box Score
                    </button>
                  </div>
                  <span style={{ fontSize: '0.75rem', color: 'var(--court-text-muted)', fontFamily: 'var(--font-mono)' }}>
                    Impact Player Ratings
                  </span>
                </div>

                {rawRoster.length > 0 ? (
                  <div className="glass-panel boxscore-table-card">
                    <table className="boxscore-table">
                      <thead>
                        <tr>
                          <th className="boxscore-player-cell">Player</th>
                          <th>Rating</th>
                          <th>MIN</th>
                          <th style={{ color: '#FFFFFF' }}>PTS</th>
                          <th>REB</th>
                          <th>AST</th>
                          <th>STL</th>
                          <th>BLK</th>
                          <th>FG</th>
                          <th>3PT</th>
                          <th>FT</th>
                          <th>PF</th>
                          <th style={{ color: '#FFFFFF', paddingRight: 12 }}>+/-</th>
                        </tr>
                      </thead>
                      <tbody>
                        {boxScoreSections.map((section) => (
                          <Fragment key={section.title}>
                            <tr className="section-divider-row">
                              <td colSpan="13">{section.title}</td>
                            </tr>
                            {section.players.map(renderBoxScoreRow)}
                          </Fragment>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : isGameDetailLoading ? (
                  <LoadingState variant="table" count={6} label="Loading box score..." />
                ) : (
                  <div className="glass-panel" style={{ padding: '48px 24px', textAlign: 'center', marginTop: 12, borderRadius: 'var(--radius-lg)' }}>
                    <div style={{ fontSize: '2rem', marginBottom: 12 }}>📊</div>
                    <p style={{ color: 'var(--court-text-muted)', fontSize: '0.9rem', marginBottom: 6 }}>
                      {activeGame?.status === 'UPCOMING'
                        ? 'Box score will be available once the game begins.'
                        : 'No box score statistics available yet for this game.'}
                    </p>
                    <span style={{ fontSize: '0.75rem', color: 'var(--court-text-muted)', opacity: 0.7 }}>
                      Real-time player stats and shooting numbers will populate automatically at tip-off.
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* TAB 3: PLAY-BY-PLAY */}
            {activeTab === 'tabPBP' && (
              <div className="pbp-view-wrapper">
                <div className="glass-panel pbp-filters-bar">
                  <div className="pbp-q-group">
                    <span style={{ color: 'var(--court-text-muted)', fontWeight: 600 }}>Period:</span>
                    {pbpQuarterFilters.map((q) => (
                      <button
                        key={q}
                        className={`pbp-q-btn ${pbpFilter === q ? 'active' : ''}`}
                        onClick={() => setPbpFilter(q)}
                      >
                        {q === 'ALL' ? 'All' : q === 'OT' ? 'OT' : `Q${q}`}
                      </button>
                    ))}
                  </div>

                  <div className="pbp-feed-status">
                    {isGameDetailLoading && pbpList.length === 0 ? (
                      <span
                        role="status"
                        aria-live="polite"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--text-secondary)', fontSize: '0.75rem', fontWeight: 600 }}
                      >
                        <LoadingSpinner size={13} />
                        <span>Syncing feed...</span>
                      </span>
                    ) : (
                      <>
                        <span className="live-pulse-dot" style={{ width: 6, height: 6, background: '#00E676' }} />
                        <span style={{ color: '#00E676', fontWeight: 700, fontFamily: 'var(--font-mono)' }}>Live Feed</span>
                      </>
                    )}
                  </div>
                </div>

                {pbpList.length > 0 ? (
                  <div className="glass-panel pbp-timeline-box">
                    {pbpList
                      .filter((item) => {
                        if (pbpFilter === 'ALL') return true;
                        if (pbpFilter === 'OT') return Number(item.q) > 4;
                        return String(item.q) === pbpFilter;
                      })
                      .map((item, idx) => {
                        const playType = String(item.type || 'PLAY').toUpperCase();
                        let tagClass = 'play';
                        if (playType === '3PT') tagClass = 'three';
                        else if (playType === '2PT' || playType === 'FT') tagClass = 'two';
                        else if (playType === 'FOUL') tagClass = 'foul';
                        else if (playType === 'TIMEOUT') tagClass = 'timeout';

                        const rawTeam = typeof item.team === 'string' ? item.team.trim() : '';
                        const upperTeam = rawTeam.toUpperCase();
                        const isHomeTeam =
                          upperTeam === 'HOME' ||
                          (Boolean(activeGame?.homeAbbr) && upperTeam === activeGame.homeAbbr.toUpperCase());
                        const isAwayTeam =
                          upperTeam === 'AWAY' ||
                          (Boolean(activeGame?.awayAbbr) && upperTeam === activeGame.awayAbbr.toUpperCase());
                        const teamLabel =
                          upperTeam === 'HOME'
                            ? (activeGame?.homeAbbr || 'HOME')
                            : upperTeam === 'AWAY'
                              ? (activeGame?.awayAbbr || 'AWAY')
                              : rawTeam;
                        const teamColor = isHomeTeam
                          ? 'var(--court-gold)'
                          : isAwayTeam
                            ? 'var(--court-green)'
                            : 'var(--court-text-muted)';

                        return (
                          <div
                            key={item.id || `${item.q ?? ''}-${item.time ?? ''}-${item.text ?? ''}-${idx}`}
                            className={`pbp-event-card ${item.highlight ? 'highlight' : ''}`}
                          >
                            <div className="pbp-time-col">
                              <span className="pbp-time-qtr">{formatPbpQuarter(item.q)}</span>
                              <span className="pbp-time-clock">{item.time}</span>
                            </div>

                            <span className={`pbp-type-tag ${tagClass}`}>{playType}</span>

                            <div className="pbp-desc-col">
                              <div className="pbp-desc-header">
                                <span
                                  className="pbp-team-label"
                                  style={{ color: teamColor }}
                                >
                                  {teamLabel}
                                </span>
                                <span className="pbp-score-label">{item.score}</span>
                              </div>
                              <p className="pbp-desc-text">{item.text}</p>
                            </div>
                          </div>
                        );
                      })}
                  </div>
                ) : (
                  <div className="glass-panel" style={{ padding: '48px 24px', textAlign: 'center', marginTop: 12, borderRadius: 'var(--radius-lg)' }}>
                    <div style={{ fontSize: '2rem', marginBottom: 12 }}>📋</div>
                    <p style={{ color: 'var(--court-text-muted)', fontSize: '0.9rem', marginBottom: 6 }}>
                      {activeGame?.status === 'UPCOMING'
                        ? 'Live play-by-play feed will start once the game tips off.'
                        : 'No play-by-play events recorded yet.'}
                    </p>
                    <span style={{ fontSize: '0.75rem', color: 'var(--court-text-muted)', opacity: 0.7 }}>
                      Real-time events will stream live as the action unfolds on the court.
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* TAB 4: LINEUPS */}
            {activeTab === 'tabLineups' && (
              <Lineups
                homeTeamName={activeGame?.home || 'Home Team'}
                awayTeamName={activeGame?.away || 'Away Team'}
                homeRoster={mergedHomeRoster}
                awayRoster={mergedAwayRoster}
                homeColor={activeGame?.homeColor}
                awayColor={activeGame?.awayColor}
                onSelectPlayer={handlePlayerClick}
              />
            )}

            {/* TAB 5: FOUR FACTORS */}
            {activeTab === 'tabAdvanced' && (
              <FourFactors
                awayName={activeGame?.away || 'Away Team'}
                homeName={activeGame?.home || 'Home Team'}
                stats={activeGame?.stats || null}
              />
            )}
          </div>

          {/* Right 4 Columns */}
          <div className="match-center-right">
            {/* Top Performers Spotlight (5-Position Basketball Court) */}
            <TopPerformers performers={allGamePlayers} onSelectPlayer={handlePlayerClick} />

            {/* Conference Standings Mini Widget */}
            <MiniStandings liveStandings={liveStandings} teamLogos={teamLogos} loading={standingsLoading} />

            {/* Stream Sync / Anti-Spoiler Delay Banner */}
            <div className="glass-highlight anti-spoiler-quick-card">
              <div className="anti-spoiler-header">
                <span className="anti-spoiler-title">
                  <span className="live-pulse-dot" style={{ width: 6, height: 6 }} />
                  <span>Anti-Spoiler Delay</span>
                </span>
                <span style={{ fontFamily: 'var(--font-mono)', color: '#FFB800', fontWeight: 800 }}>
                  {antiSpoilerDelay === 0 ? '0s (Live)' : `+${antiSpoilerDelay}s Delay`}
                </span>
              </div>
              <p style={{ color: 'var(--court-text-muted)', fontSize: '0.7rem', lineHeight: 1.4, marginBottom: 8 }}>
                Sync live notifications and score updates to match your cable or NBA League Pass broadcast feed.
              </p>
              <input
                type="range"
                min="0"
                max="60"
                step="5"
                value={antiSpoilerDelay}
                onChange={(e) => setAntiSpoilerDelay(Number(e.target.value))}
                style={{ width: '100%', accentColor: 'var(--court-accent)', cursor: 'pointer' }}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Player Detail Profile Modal */}
      {selectedPlayer && (
        <PlayerModal
          player={mergePlayerRating(selectedPlayer, liveRatings)}
          teamName={playerModalTeam}
          onClose={() => setSelectedPlayer(null)}
        />
      )}
    </main>
  );
}

export default Home;
