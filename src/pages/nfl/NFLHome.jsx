import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  cachedFetch,
  getCached,
  setCached,
  getSportCacheKey,
  peekCachedFetch,
  prefetchCachedFetch,
  isFinalStatus,
  LIVE_TTL_MS,
  UPCOMING_TTL_MS,
  STANDINGS_TTL_MS,
  FINAL_TTL_MS,
} from '../../utils/cache';
import { useSportPolling } from '../../utils/polling';
import { useStreamDelay } from '../../utils/streamDelay';
import * as teamLogoUtils from '../../utils/useTeamLogos';
import { useTimezone } from '../../context/useTimezone';
import {
  NFLScorebugHero,
  NFLYardsAndStats,
  NFLBoxScore,
  NFLScoringDrives,
  NFLTopPerformers,
  NFLMiniStandings,
} from '../../components/nfl';
import { useLiveRatings } from '../../features/ratings';
import LoadingState from '../../components/LoadingState';
import './NFL.css';

const { useTeamLogos } = teamLogoUtils;
const optimizeLogoUrl =
  typeof teamLogoUtils.optimizeLogoUrl === 'function'
    ? teamLogoUtils.optimizeLogoUrl
    : (url) => url;

const SPORT = 'nfl';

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
      awayQuarters: Array.isArray(incoming.awayQuarters) && incoming.awayQuarters.length > 0
        ? incoming.awayQuarters
        : existing.awayQuarters,
      homeQuarters: Array.isArray(incoming.homeQuarters) && incoming.homeQuarters.length > 0
        ? incoming.homeQuarters
        : existing.homeQuarters,
      lineScore: Array.isArray(incoming.lineScore) && incoming.lineScore.length > 0
        ? incoming.lineScore
        : existing.lineScore,
    };
  });
}

function normalizeMatchCenterData(payload) {
  if (Array.isArray(payload)) {
    const live = payload.filter((g) => g?.status === 'LIVE');
    const fin = payload.filter((g) => g?.status === 'FINAL');
    const upcoming = payload.filter((g) => g?.status === 'UPCOMING');
    return { recent: [...live, ...fin], upcoming };
  }

  if (payload && typeof payload === 'object') {
    const rawLive = Array.isArray(payload.live) ? payload.live : [];
    const rawRecent = Array.isArray(payload.recent) ? payload.recent : [];
    const rawUpcoming = Array.isArray(payload.upcoming) ? payload.upcoming : [];
    const rawGames = Array.isArray(payload.games) ? payload.games : [];

    if (rawLive.length > 0 || rawRecent.length > 0 || rawUpcoming.length > 0) {
      const seen = new Set();
      const recent = [];
      for (const g of [...rawLive, ...rawRecent]) {
        if (g && g.id && !seen.has(g.id)) {
          seen.add(g.id);
          recent.push(g);
        }
      }
      recent.sort((a, b) => (a.status === 'LIVE' ? 0 : 1) - (b.status === 'LIVE' ? 0 : 1));
      return { recent, upcoming: rawUpcoming };
    }

    if (rawGames.length > 0) {
      return normalizeMatchCenterData(rawGames);
    }
  }

  return { recent: [], upcoming: [] };
}

function hasUsableTeamStats(ts) {
  if (!ts || typeof ts !== 'object') return false;
  return Boolean(
    (Array.isArray(ts.rows) && ts.rows.length > 0) ||
      ts.totalYards ||
      ts.passingYards ||
      ts.rushingYards
  );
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

function hasUsablePerformers(perf) {
  if (!perf) return false;
  if (Array.isArray(perf)) return perf.length > 0;
  if (typeof perf === 'object') {
    return Object.values(perf).some((v) =>
      Array.isArray(v) ? v.length > 0 : Boolean(v && typeof v === 'object')
    );
  }
  return false;
}

function mergeGameDetail(existing, incoming) {
  if (!incoming || typeof incoming !== 'object') return existing;
  if (!existing) return incoming;

  const hasArr = (arr) => Array.isArray(arr) && arr.length > 0;

  return {
    ...existing,
    ...incoming,
    teamStats: hasUsableTeamStats(incoming.teamStats)
      ? incoming.teamStats
      : (hasUsableTeamStats(existing.teamStats) ? existing.teamStats : incoming.teamStats),
    boxScore: hasUsableBoxScore(incoming.boxScore)
      ? incoming.boxScore
      : (hasUsableBoxScore(existing.boxScore) ? existing.boxScore : incoming.boxScore),
    drives: hasArr(incoming.drives)
      ? incoming.drives
      : (hasArr(existing.drives) ? existing.drives : incoming.drives),
    scoringSummary: hasArr(incoming.scoringSummary)
      ? incoming.scoringSummary
      : (hasArr(existing.scoringSummary) ? existing.scoringSummary : incoming.scoringSummary),
    topPerformers: hasUsablePerformers(incoming.topPerformers)
      ? incoming.topPerformers
      : (hasUsablePerformers(existing.topPerformers) ? existing.topPerformers : incoming.topPerformers),
    lineScore: hasArr(incoming.lineScore) ? incoming.lineScore : existing.lineScore,
    awayQuarters: hasArr(incoming.awayQuarters) ? incoming.awayQuarters : existing.awayQuarters,
    homeQuarters: hasArr(incoming.homeQuarters) ? incoming.homeQuarters : existing.homeQuarters,
    currentDrive: incoming.currentDrive ?? existing.currentDrive,
  };
}

function mergeActiveGameSummaryAndDetail(summaryGame, detail) {
  if (!summaryGame) return null;
  if (!detail) return summaryGame;

  return {
    ...detail,
    ...summaryGame,
    teamStats: hasUsableTeamStats(detail.teamStats) ? detail.teamStats : summaryGame.teamStats,
    boxScore: hasUsableBoxScore(detail.boxScore) ? detail.boxScore : summaryGame.boxScore,
    drives: Array.isArray(detail.drives) && detail.drives.length > 0 ? detail.drives : summaryGame.drives,
    scoringSummary: Array.isArray(detail.scoringSummary) && detail.scoringSummary.length > 0
      ? detail.scoringSummary
      : summaryGame.scoringSummary,
    topPerformers: hasUsablePerformers(detail.topPerformers)
      ? detail.topPerformers
      : summaryGame.topPerformers,
    currentDrive: summaryGame.currentDrive ?? detail.currentDrive,
    situation: summaryGame.situation ?? detail.situation,
    lineScore: Array.isArray(detail.lineScore) && detail.lineScore.length > 0
      ? detail.lineScore
      : summaryGame.lineScore,
    awayQuarters: Array.isArray(detail.awayQuarters) && detail.awayQuarters.length > 0
      ? detail.awayQuarters
      : summaryGame.awayQuarters,
    homeQuarters: Array.isArray(detail.homeQuarters) && detail.homeQuarters.length > 0
      ? detail.homeQuarters
      : summaryGame.homeQuarters,
    arena: detail.arena || summaryGame.arena,
    broadcast: detail.broadcast || summaryGame.broadcast,
  };
}

function filterGamesList(gamesList, filter) {
  return gamesList.filter((g) => {
    if (filter === 'LIVE') return g.status === 'LIVE';
    if (filter === 'AFC') return g.awayConference === 'AFC' || g.homeConference === 'AFC';
    if (filter === 'NFC') return g.awayConference === 'NFC' || g.homeConference === 'NFC';
    return true;
  });
}

function getNflDetailTtl(status) {
  const upper = String(status || '').toUpperCase();
  if (isFinalStatus(upper)) return FINAL_TTL_MS;
  if (upper === 'LIVE' || upper === 'IN_PROGRESS' || upper === 'HALFTIME') return LIVE_TTL_MS;
  return UPCOMING_TTL_MS;
}

function readInitialMatchCenter(cacheKey) {
  const cached = getCached(cacheKey, 30000);
  if (cached?.data) return normalizeMatchCenterData(cached.data);
  const persisted = peekCachedFetch('/api/nfl/games/matchcenter') || peekCachedFetch('/api/nfl/games/today');
  return normalizeMatchCenterData(persisted);
}

function NFLHome() {
  const { formatTime } = useTimezone();
  const cacheKey = getSportCacheKey(SPORT, 'matchcenter_games_v3');

  const [schedule, setSchedule] = useState(() => readInitialMatchCenter(cacheKey));

  const [matchBlock, setMatchBlock] = useState(() => {
    const initial = readInitialMatchCenter(cacheKey);
    return initial.recent.length === 0 && initial.upcoming.length > 0 ? 'UPCOMING' : 'RECENT';
  });

  const [quickFilter, setQuickFilter] = useState('ALL');
  const [activeGameId, setActiveGameId] = useState(() => {
    const initial = readInitialMatchCenter(cacheKey);
    const initialBlock = initial.recent.length === 0 && initial.upcoming.length > 0
      ? initial.upcoming
      : initial.recent;
    return initialBlock[0]?.id || null;
  });

  const [activeTab, setActiveTab] = useState('tabOverview');
  const [gameDetailsById, setGameDetailsById] = useState(() => {
    const initial = readInitialMatchCenter(cacheKey);
    const firstId = initial.recent[0]?.id || initial.upcoming[0]?.id || null;
    const cachedDetail = firstId ? peekCachedFetch(`/api/nfl/games/${firstId}`) : null;
    return cachedDetail && typeof cachedDetail === 'object' && !cachedDetail.error
      ? { [firstId]: cachedDetail }
      : {};
  });
  const [loadingDetailGameId, setLoadingDetailGameId] = useState(null);
  const [seasonInfoByGameId, setSeasonInfoByGameId] = useState({});
  const [standings, setStandings] = useState(() => peekCachedFetch('/api/nfl/standings'));
  const [standingsLoading, setStandingsLoading] = useState(() => !peekCachedFetch('/api/nfl/standings'));
  const [seasonLeaders, setSeasonLeaders] = useState(() => peekCachedFetch('/api/nfl/stats/leaders'));
  const [leadersLoading, setLeadersLoading] = useState(() => !peekCachedFetch('/api/nfl/stats/leaders'));
  const [scoreFlashing, setScoreFlashing] = useState(false);
  const [livePollState, setLivePollState] = useState({ gameId: null, tick: 0 });
  const [streamDelay, setStreamDelay] = useStreamDelay();

  const teamLogos = useTeamLogos('nfl');

  const recentGames = schedule.recent;
  const upcomingGames = schedule.upcoming;
  const blockGames = useMemo(
    () => (matchBlock === 'UPCOMING' ? upcomingGames : recentGames),
    [matchBlock, upcomingGames, recentGames]
  );
  const filteredGames = useMemo(
    () => filterGamesList(blockGames, quickFilter),
    [blockGames, quickFilter]
  );
  const hasLiveGame =
    recentGames.some((g) => g.status === 'LIVE') ||
    upcomingGames.some((g) => g.status === 'LIVE');
  const hasRecentLive = recentGames.some((g) => g.status === 'LIVE');

  const activeGame = filteredGames.find((g) => g.id === activeGameId) || filteredGames[0] || null;
  const effectiveActiveGameId = activeGame?.id || null;
  const activeDetail = effectiveActiveGameId ? gameDetailsById[effectiveActiveGameId] : null;
  const mergedActiveGame = useMemo(
    () => (activeGame ? mergeActiveGameSummaryAndDetail(activeGame, activeDetail) : null),
    [activeGame, activeDetail]
  );
  const detailLoading = Boolean(
    effectiveActiveGameId && loadingDetailGameId === effectiveActiveGameId && !activeDetail
  );
  const activeSeasonInfo = effectiveActiveGameId
    ? seasonInfoByGameId[effectiveActiveGameId] || null
    : null;

  const activeStatusUpper = String(activeGame?.status || '').toUpperCase();
  const { ratings: liveRatings, lastDeltas } = useLiveRatings(effectiveActiveGameId, {
    sport: 'nfl',
    isLive: activeStatusUpper === 'LIVE',
    isFinal: isFinalStatus(activeStatusUpper),
    enabled: Boolean(effectiveActiveGameId && activeStatusUpper !== 'UPCOMING'),
  });

  const activeGameIdRef = useRef(effectiveActiveGameId);
  const activeGameStatusRef = useRef(activeGame?.status ?? null);
  const hasLiveGameRef = useRef(hasLiveGame);
  const matchBlockRef = useRef(matchBlock);
  const quickFilterRef = useRef(quickFilter);
  const hasAutoSelectedBlockRef = useRef(false);
  const userSelectedBlockRef = useRef(false);
  const hasPolledOnceRef = useRef(false);
  const lastDetailFetchAtRef = useRef(0);
  const gameDetailsRef = useRef(gameDetailsById);
  const forcedBoxScoreGamesRef = useRef(new Set());
  const prefetchedGamesRef = useRef(new Set());

  useEffect(() => {
    gameDetailsRef.current = gameDetailsById;
  }, [gameDetailsById]);

  useEffect(() => {
    activeGameIdRef.current = effectiveActiveGameId;
    activeGameStatusRef.current = activeGame?.status ?? null;
    hasLiveGameRef.current = hasLiveGame;
  }, [effectiveActiveGameId, activeGame?.status, hasLiveGame]);

  useEffect(() => {
    matchBlockRef.current = matchBlock;
  }, [matchBlock]);

  useEffect(() => {
    quickFilterRef.current = quickFilter;
  }, [quickFilter]);

  const prefetchGame = useCallback((game) => {
    if (!game || !game.id) return;
    const statusUpper = String(game.status || '').toUpperCase();
    if (statusUpper === 'UPCOMING') return;
    const key = `${game.id}:${statusUpper}`;
    if (prefetchedGamesRef.current.has(key)) return;
    prefetchedGamesRef.current.add(key);

    prefetchCachedFetch(`/api/nfl/games/${game.id}`, {
      ttlMs: getNflDetailTtl(statusUpper),
    });
  }, []);

  const selectGame = (nextId) => {
    if (nextId !== activeGameIdRef.current) {
      activeGameIdRef.current = nextId;
      const cachedDetail = peekCachedFetch(`/api/nfl/games/${nextId}`);
      if (cachedDetail && typeof cachedDetail === 'object' && !cachedDetail.error && !gameDetailsRef.current[nextId]) {
        setGameDetailsById((prev) => ({ ...prev, [nextId]: cachedDetail }));
      }
      setScoreFlashing(false);
    }
    setActiveGameId(nextId);
  };

  const handleBlockChange = (nextBlock) => {
    userSelectedBlockRef.current = true;
    matchBlockRef.current = nextBlock;
    setMatchBlock(nextBlock);

    const nextBlockGames = nextBlock === 'UPCOMING' ? upcomingGames : recentGames;
    const nextFiltered = filterGamesList(nextBlockGames, quickFilter);
    const currentId = activeGameIdRef.current;
    if (!currentId || !nextFiltered.some((g) => g.id === currentId)) {
      const nextId = nextFiltered[0]?.id || null;
      activeGameIdRef.current = nextId;
      setActiveGameId(nextId);
      setScoreFlashing(false);
    }
  };

  const handleQuickFilterChange = (nextFilter) => {
    quickFilterRef.current = nextFilter;
    setQuickFilter(nextFilter);

    const nextFiltered = filterGamesList(blockGames, nextFilter);
    const currentId = activeGameIdRef.current;
    if (!currentId || !nextFiltered.some((g) => g.id === currentId)) {
      const nextId = nextFiltered[0]?.id || null;
      activeGameIdRef.current = nextId;
      setActiveGameId(nextId);
      setScoreFlashing(false);
    }
  };

  const fetchMatchCenter = useCallback(async () => {
    const hasMatchCenterGames = (d) =>
      Boolean(
        d &&
          (Array.isArray(d)
            ? d.length > 0
            : (d.live?.length || 0) > 0 ||
              (d.recent?.length || 0) > 0 ||
              (d.upcoming?.length || 0) > 0 ||
              (d.games?.length || 0) > 0)
      );

    const shouldForce = hasPolledOnceRef.current && hasLiveGameRef.current;

    try {
      const data = await cachedFetch('/api/nfl/games/matchcenter', {
        force: shouldForce,
        ttlMs: LIVE_TTL_MS,
        validate: hasMatchCenterGames,
      });
      if (data) return data;
    } catch {
      // Fallback to /api/nfl/games/today when /matchcenter fails
    }
    return cachedFetch('/api/nfl/games/today', {
      force: shouldForce,
      ttlMs: LIVE_TTL_MS,
      validate: (d) => Array.isArray(d) && d.length > 0,
    });
  }, []);

  const { loading: gamesPollingLoading } = useSportPolling(fetchMatchCenter, {
    sport: 'nfl',
    isLive: hasLiveGame,
    retryOnEmpty: true,
    delaySeconds: streamDelay,
    onData: (data) => {
      if (!data) return;
      const normalized = normalizeMatchCenterData(data);
      setSchedule((prev) => ({
        recent: mergeGamesList(prev.recent, normalized.recent),
        upcoming: mergeGamesList(prev.upcoming, normalized.upcoming),
      }));
      if (normalized.recent.length > 0 || normalized.upcoming.length > 0) {
        setCached(cacheKey, normalized);
      }

      let targetBlock = matchBlockRef.current;
      if (!hasAutoSelectedBlockRef.current) {
        hasAutoSelectedBlockRef.current = true;
        if (
          !userSelectedBlockRef.current &&
          normalized.recent.length === 0 &&
          normalized.upcoming.length > 0
        ) {
          targetBlock = 'UPCOMING';
          matchBlockRef.current = 'UPCOMING';
          setMatchBlock('UPCOMING');
        }
      }

      const activePool = targetBlock === 'UPCOMING' ? normalized.upcoming : normalized.recent;
      const visibleGames = filterGamesList(activePool, quickFilterRef.current);

      if (visibleGames.length > 0) {
        const currentActiveId = activeGameIdRef.current;
        const nextActiveId =
          currentActiveId && visibleGames.some((g) => g.id === currentActiveId)
            ? currentActiveId
            : visibleGames[0].id;
        const nextActiveGame = visibleGames.find((g) => g.id === nextActiveId);
        const wasLive = activeGameStatusRef.current === 'LIVE';
        const shouldRefreshDetail =
          hasPolledOnceRef.current &&
          nextActiveId === currentActiveId &&
          (nextActiveGame?.status === 'LIVE' || wasLive) &&
          Date.now() - lastDetailFetchAtRef.current >= 1000;

        hasPolledOnceRef.current = true;
        activeGameIdRef.current = nextActiveId;
        activeGameStatusRef.current = nextActiveGame?.status ?? null;
        setActiveGameId(nextActiveId);

        if (shouldRefreshDetail) {
          setLivePollState((prev) => ({ gameId: nextActiveId, tick: prev.tick + 1 }));
        }

        // Eagerly prefetch up to 2 other LIVE/FINAL games
        visibleGames
          .filter((g) => g.id !== nextActiveId && String(g.status || '').toUpperCase() !== 'UPCOMING')
          .sort((a, b) => (a.status === 'LIVE' ? 0 : 1) - (b.status === 'LIVE' ? 0 : 1))
          .slice(0, 2)
          .forEach(prefetchGame);
      } else {
        hasPolledOnceRef.current = true;
        activeGameIdRef.current = null;
        activeGameStatusRef.current = null;
        setActiveGameId(null);
      }
    },
  });

  // Fetch Standings and Season Leaders on mount
  useEffect(() => {
    let cancelled = false;
    cachedFetch('/api/nfl/standings', {
      ttlMs: STANDINGS_TTL_MS,
      swr: true,
      onRevalidate: (fresh) => {
        if (!cancelled && fresh) setStandings(fresh);
      },
    })
      .then((d) => {
        if (!cancelled && d) setStandings(d);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setStandingsLoading(false);
      });

    cachedFetch('/api/nfl/stats/leaders', {
      ttlMs: STANDINGS_TTL_MS,
      swr: true,
      onRevalidate: (fresh) => {
        if (!cancelled && fresh) setSeasonLeaders(fresh);
      },
    })
      .then((d) => {
        if (!cancelled && d) setSeasonLeaders(d);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLeadersLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Fetch full game detail whenever activeGameId changes or on live poll tick
  useEffect(() => {
    if (!effectiveActiveGameId) return undefined;
    const controller = new AbortController();
    let cancelled = false;
    const requestedGameId = effectiveActiveGameId;
    const cachedDetail = peekCachedFetch(`/api/nfl/games/${requestedGameId}`);
    const existingDetail = gameDetailsRef.current[requestedGameId] || cachedDetail;
    const status = String(activeGameStatusRef.current || existingDetail?.status || '').toUpperCase();
    const isLive = status === 'LIVE';
    const isForcedLiveRefresh =
      isLive &&
      livePollState.gameId === requestedGameId &&
      livePollState.tick > 0;
    const needsBoxScoreForce =
      status !== 'UPCOMING' &&
      Boolean(existingDetail) &&
      !hasUsableBoxScore(existingDetail?.boxScore) &&
      !forcedBoxScoreGamesRef.current.has(requestedGameId);
    const shouldForce = Boolean(isForcedLiveRefresh || needsBoxScoreForce);
    if (shouldForce && status !== 'UPCOMING') {
      forcedBoxScoreGamesRef.current.add(requestedGameId);
    }
    const detailTtl = getNflDetailTtl(status);
    lastDetailFetchAtRef.current = Date.now();

    const loadingTimer = setTimeout(() => {
      if (!cancelled) setLoadingDetailGameId(requestedGameId);
    }, 0);

    cachedFetch(`/api/nfl/games/${requestedGameId}`, {
      force: shouldForce,
      ttlMs: detailTtl,
      signal: controller.signal,
    })
      .then(async (detail) => {
        if (cancelled || !detail || typeof detail !== 'object' || detail.error) return;
        let resolvedDetail = detail;
        const detailStatus = String(detail.status || status).toUpperCase();
        if (
          !shouldForce &&
          detailStatus !== 'UPCOMING' &&
          !hasUsableBoxScore(detail.boxScore) &&
          !forcedBoxScoreGamesRef.current.has(requestedGameId)
        ) {
          forcedBoxScoreGamesRef.current.add(requestedGameId);
          try {
            const freshDetail = await cachedFetch(`/api/nfl/games/${requestedGameId}`, {
              force: true,
              ttlMs: getNflDetailTtl(detailStatus),
              signal: controller.signal,
            });
            if (!cancelled && freshDetail && typeof freshDetail === 'object' && !freshDetail.error) {
              resolvedDetail = freshDetail;
            }
          } catch {
            // Keep initial detail on forced retry failure
          }
        }
        if (cancelled) return;
        setGameDetailsById((prev) => ({
          ...prev,
          [requestedGameId]: mergeGameDetail(prev[requestedGameId], resolvedDetail),
        }));
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) {
          setLoadingDetailGameId((prev) => (prev === requestedGameId ? null : prev));
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(loadingTimer);
    };
  }, [effectiveActiveGameId, livePollState]);

  // Fetch away & home season info keyed by gameId for Matchup Preview & Team Context
  const activeAwayAbbr = activeGame?.awayAbbr || '';
  const activeHomeAbbr = activeGame?.homeAbbr || '';

  useEffect(() => {
    if (!effectiveActiveGameId || (!activeAwayAbbr && !activeHomeAbbr)) return undefined;
    if (seasonInfoByGameId[effectiveActiveGameId]) return undefined;

    let cancelled = false;
    const requestedGameId = effectiveActiveGameId;

    Promise.all([
      activeAwayAbbr
        ? cachedFetch(`/api/nfl/team/${encodeURIComponent(activeAwayAbbr)}/info`, { ttlMs: STANDINGS_TTL_MS }).catch(() => null)
        : Promise.resolve(null),
      activeHomeAbbr
        ? cachedFetch(`/api/nfl/team/${encodeURIComponent(activeHomeAbbr)}/info`, { ttlMs: STANDINGS_TTL_MS }).catch(() => null)
        : Promise.resolve(null),
    ]).then(([away, home]) => {
      if (cancelled || (!away && !home)) return;
      setSeasonInfoByGameId((prev) => ({
        ...prev,
        [requestedGameId]: { away, home },
      }));
    });

    return () => {
      cancelled = true;
    };
  }, [effectiveActiveGameId, activeAwayAbbr, activeHomeAbbr, seasonInfoByGameId]);

  // Score flash detection on LIVE score increases
  const prevScoresRef = useRef({ gameId: null, home: null, away: null });
  const flashTimersRef = useRef({ start: null, clear: null, reset: null });
  const activeGameIdentity = mergedActiveGame?.id ?? null;
  const activeHomeScore = mergedActiveGame?.homeScore;
  const activeAwayScore = mergedActiveGame?.awayScore;
  const activeStatus = mergedActiveGame?.status;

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

  const hasAnyGames = recentGames.length > 0 || upcomingGames.length > 0;
  const gamesLoading = gamesPollingLoading && !hasAnyGames;

  const liveCountInBlock = useMemo(
    () => blockGames.filter((g) => g.status === 'LIVE').length,
    [blockGames]
  );

  return (
    <main className="nfl-home-page">
      {/* Sub-Nav Block Switcher & Quick Filters */}
      <nav className="court-subnav nfl-subnav" aria-label="NFL schedule block and filters">
        <div className="container court-subnav-inner">
          <div className="date-carousel" role="group" aria-label="Match block switcher">
            <button
              type="button"
              className={`date-btn ${matchBlock === 'RECENT' ? 'active' : ''}`}
              onClick={() => handleBlockChange('RECENT')}
              id="nfl-block-recent"
            >
              {hasRecentLive && <span className="live-pulse-dot" />}
              <span>Recent Matches</span>
              <span className="date-btn-sub">({recentGames.length})</span>
            </button>
            <button
              type="button"
              className={`date-btn ${matchBlock === 'UPCOMING' ? 'active' : ''}`}
              onClick={() => handleBlockChange('UPCOMING')}
              id="nfl-block-upcoming"
            >
              <span>Upcoming Matches</span>
              <span className="date-btn-sub">({upcomingGames.length})</span>
            </button>
          </div>

          <div className="filter-pills" role="group" aria-label="Match filters">
            <button
              type="button"
              className={`filter-pill ${quickFilter === 'ALL' ? 'active' : ''}`}
              onClick={() => handleQuickFilterChange('ALL')}
            >
              All ({blockGames.length})
            </button>
            <button
              type="button"
              className={`filter-pill ${quickFilter === 'LIVE' ? 'active' : ''}`}
              onClick={() => handleQuickFilterChange('LIVE')}
            >
              Live ({liveCountInBlock})
            </button>
            <button
              type="button"
              className={`filter-pill ${quickFilter === 'AFC' ? 'active' : ''}`}
              onClick={() => handleQuickFilterChange('AFC')}
            >
              AFC
            </button>
            <button
              type="button"
              className={`filter-pill ${quickFilter === 'NFC' ? 'active' : ''}`}
              onClick={() => handleQuickFilterChange('NFC')}
            >
              NFC
            </button>
          </div>
        </div>
      </nav>

      {/* Scoreboard Matchups Carousel Bar */}
      <section className="scoreboard-bar" aria-label="NFL matchups scoreboard">
        <div className="container">
          <div className="scoreboard-bar-header">
            <span
              style={{
                fontWeight: 800,
                color: 'var(--court-text-muted)',
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
              }}
            >
              {matchBlock === 'UPCOMING'
                ? 'NFL Schedule • Upcoming Matches'
                : 'NFL Match Center • Recent Results'}
            </span>
            <span style={{ color: 'var(--court-text-muted)', fontSize: '0.7rem' }}>
              Select a match to view scores, yards &amp; drive telemetry
            </span>
          </div>

          <div className="scoreboard-list">
            {filteredGames.length > 0 ? (
              filteredGames.map((g) => {
                const isActive = g.id === effectiveActiveGameId;
                const isGameLive = g.status === 'LIVE';
                const isUpcoming = g.status === 'UPCOMING';
                const awayLogo = optimizeLogoUrl(g.awayLogo || teamLogos[g.awayAbbr]);
                const homeLogo = optimizeLogoUrl(g.homeLogo || teamLogos[g.homeAbbr]);

                return (
                  <button
                    type="button"
                    key={g.id}
                    id={`match-card-${g.id}`}
                    className={`match-card ${isActive ? 'active' : ''}`}
                    onClick={() => selectGame(g.id)}
                    onMouseEnter={() => prefetchGame(g)}
                    onFocus={() => prefetchGame(g)}
                    aria-pressed={isActive}
                  >
                    <div className="match-card-top">
                      <span>
                        {g.awayConference || 'NFL'} vs {g.homeConference || 'NFL'}
                      </span>
                      {isGameLive ? (
                        <span style={{ display: 'flex', alignItems: 'center', gap: 4, color: '#FF6B6B' }}>
                          <span
                            className="live-pulse-dot"
                            style={{ width: 5, height: 5, background: '#FF3B30' }}
                          />
                          <span>{g.quarter || g.time || 'LIVE'}</span>
                        </span>
                      ) : (
                        <span style={{ color: g.status === 'FINAL' ? 'var(--court-text-muted)' : '#FFB800' }}>
                          {g.status === 'FINAL' ? 'FINAL' : formatTime(g, { includeDay: true }) || 'Upcoming'}
                        </span>
                      )}
                    </div>

                    {/* Away Team */}
                    <div className="match-card-row">
                      <div className="match-card-team">
                        {awayLogo ? (
                          <img
                            src={awayLogo}
                            alt={g.awayAbbr}
                            className="match-card-logo"
                            decoding="async"
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                            }}
                          />
                        ) : (
                          <span className="match-card-abbr">{g.awayAbbr}</span>
                        )}
                        <span className="match-card-team-name">
                          {g.away}
                        </span>
                      </div>
                      <span
                        className={`match-card-score ${
                          !isUpcoming && g.awayScore > g.homeScore ? 'winner' : ''
                        }`}
                      >
                        {isUpcoming ? '—' : g.awayScore}
                      </span>
                    </div>

                    {/* Home Team */}
                    <div className="match-card-row">
                      <div className="match-card-team">
                        {homeLogo ? (
                          <img
                            src={homeLogo}
                            alt={g.homeAbbr}
                            className="match-card-logo"
                            decoding="async"
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                            }}
                          />
                        ) : (
                          <span className="match-card-abbr">{g.homeAbbr}</span>
                        )}
                        <span className="match-card-team-name">
                          {g.home}
                        </span>
                      </div>
                      <span
                        className={`match-card-score ${
                          !isUpcoming && g.homeScore > g.awayScore ? 'winner' : ''
                        }`}
                      >
                        {isUpcoming ? '—' : g.homeScore}
                      </span>
                    </div>
                  </button>
                );
              })
            ) : gamesLoading ? (
              <LoadingState
                variant="card-strip"
                count={4}
                showLabel={false}
                label="Loading NFL games..."
              />
            ) : (
              <div style={{ padding: '24px 16px', color: 'var(--court-text-muted)', fontSize: '0.85rem' }}>
                No NFL matches found for this filter. Switch between Recent and Upcoming Matches or clear conference filters.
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
            {mergedActiveGame ? (
              <NFLScorebugHero
                game={mergedActiveGame}
                teamLogos={teamLogos}
                scoreFlashing={scoreFlashing}
              />
            ) : gamesLoading ? (
              <LoadingState
                variant="detail"
                showLabel={false}
                label="Loading NFL match center..."
              />
            ) : (
              <div className="glass-panel nfl-home-empty-card">
                <h2 style={{ fontSize: '1.25rem', fontWeight: 800, marginBottom: 8 }}>NFL Match Center</h2>
                <p style={{ color: 'var(--court-text-muted)', fontSize: '0.85rem' }}>
                  No games selected in this view. Choose Recent or Upcoming Matches above to explore live telemetry, yardage splits, and box scores.
                </p>
              </div>
            )}

            {/* Match Center Navigation Tabs */}
            <div className="center-tabs-nav" role="tablist" aria-label="NFL Match Center views">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'tabOverview'}
                className={`center-tab-btn ${activeTab === 'tabOverview' ? 'active' : ''}`}
                onClick={() => setActiveTab('tabOverview')}
                id="nfl-tab-overview"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                  <path d="M3 3v18h18" />
                  <path d="M7 15l4-4 4 3 5-6" />
                </svg>
                <span>Overview &amp; Yards</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'tabBoxScore'}
                className={`center-tab-btn ${activeTab === 'tabBoxScore' ? 'active' : ''}`}
                onClick={() => setActiveTab('tabBoxScore')}
                id="nfl-tab-boxscore"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <rect x="3" y="3" width="18" height="18" rx="2" />
                  <line x1="3" y1="9" x2="21" y2="9" />
                  <line x1="9" y1="21" x2="9" y2="9" />
                </svg>
                <span>Player Box Score</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'tabDrives'}
                className={`center-tab-btn ${activeTab === 'tabDrives' ? 'active' : ''}`}
                onClick={() => setActiveTab('tabDrives')}
                id="nfl-tab-drives"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <path d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                <span>Scoring &amp; Drives</span>
                {mergedActiveGame?.status === 'LIVE' && (
                  <span className="live-pulse-dot" style={{ width: 6, height: 6, background: '#00E676' }} />
                )}
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'tabPreview'}
                className={`center-tab-btn ${activeTab === 'tabPreview' ? 'active' : ''}`}
                onClick={() => setActiveTab('tabPreview')}
                id="nfl-tab-preview"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <path d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
                <span>Team Preview</span>
              </button>
            </div>

            {mergedActiveGame && activeTab === 'tabOverview' && (
              <NFLYardsAndStats
                game={mergedActiveGame}
                teamStats={mergedActiveGame.teamStats}
                teamSeasonInfo={activeSeasonInfo}
                teamLogos={teamLogos}
                detailLoading={detailLoading}
              />
            )}

            {mergedActiveGame && activeTab === 'tabBoxScore' && (
              <NFLBoxScore
                game={mergedActiveGame}
                boxScore={mergedActiveGame.boxScore}
                detailLoading={detailLoading}
                liveRatings={liveRatings}
                lastDeltas={lastDeltas}
              />
            )}

            {mergedActiveGame && activeTab === 'tabDrives' && (
              <NFLScoringDrives game={mergedActiveGame} />
            )}

            {mergedActiveGame && activeTab === 'tabPreview' && (
              <NFLYardsAndStats
                game={{ ...mergedActiveGame, status: 'UPCOMING' }}
                teamStats={null}
                teamSeasonInfo={activeSeasonInfo}
                teamLogos={teamLogos}
                detailLoading={false}
              />
            )}
          </div>

          {/* Right 4 Columns */}
          <aside className="match-center-right" aria-label="NFL Match Center sidebar">
            <NFLTopPerformers
              performers={mergedActiveGame?.topPerformers}
              seasonLeaders={seasonLeaders}
              game={mergedActiveGame}
              liveRatings={liveRatings}
              lastDeltas={lastDeltas}
              loading={leadersLoading}
            />

            <NFLMiniStandings
              standings={standings}
              teamLogos={teamLogos}
              loading={standingsLoading}
            />

            {/* Stream Sync / Anti-Spoiler Delay Card */}
            <div className="glass-highlight anti-spoiler-quick-card">
              <div className="anti-spoiler-header">
                <span className="anti-spoiler-title">
                  <span className="live-pulse-dot" style={{ width: 6, height: 6 }} />
                  <span>Anti-Spoiler Delay</span>
                </span>
                <span style={{ fontFamily: 'var(--font-mono)', color: '#FFB800', fontWeight: 800 }}>
                  {streamDelay === 0 ? '0s (Live)' : `+${streamDelay}s Delay`}
                </span>
              </div>
              <p style={{ color: 'var(--court-text-muted)', fontSize: '0.7rem', lineHeight: 1.4, marginBottom: 8 }}>
                Sync live scores and drive updates to match your TV or NFL Sunday Ticket stream delay.
              </p>
              <input
                type="range"
                min="0"
                max="60"
                step="5"
                value={streamDelay}
                aria-label="Anti-Spoiler Delay in seconds"
                onChange={(e) => setStreamDelay(Number(e.target.value))}
                style={{ width: '100%', accentColor: 'var(--court-accent)', cursor: 'pointer' }}
              />
            </div>
          </aside>
        </div>
      </section>
    </main>
  );
}

export default NFLHome;
