import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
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
  FINAL_TTL_MS,
} from '../../utils/cache';
import { useSportPolling } from '../../utils/polling';
import { useStreamDelay } from '../../utils/streamDelay';
import { useTimezone } from '../../context/useTimezone';
import PlayerModal from '../../components/PlayerModal';
import LoadingState from '../../components/LoadingState';
import { useLiveRatings } from '../../features/ratings';
import {
  FootballCrest,
  FootballLeagueBar,
  FootballScorebugHero,
  FootballMatchStats,
  FootballLineups,
  FootballEventsTimeline,
  FootballTopPerformers,
  FootballMiniTable,
} from '../../components/football';
import { layoutLineupOnPitch } from '../../components/football/footballFormation';
import { resolveMatchKitColors } from '../../components/football/kitColors';
import './Football.css';
import '../../components/UnifiedScoreboard.css';

const SPORT = 'football';

const DEFAULT_LEAGUES = [
  { slug: 'epl', label: 'EPL', shortName: 'EPL', name: 'Premier League', abbr: 'EPL', color: '#408a71' },
  { slug: 'laliga', label: 'La Liga', shortName: 'La Liga', name: 'La Liga', abbr: 'LAL', color: '#f59e0b' },
  { slug: 'seriea', label: 'Serie A', shortName: 'Serie A', name: 'Serie A', abbr: 'SER', color: '#38bdf8' },
  { slug: 'bundesliga', label: 'Bundesliga', shortName: 'Bundesliga', name: 'Bundesliga', abbr: 'BUN', color: '#ef4444' },
  { slug: 'ligue1', label: 'Ligue 1', shortName: 'Ligue 1', name: 'Ligue 1', abbr: 'L1', color: '#a78bfa' },
];

function isLiveStatus(status) {
  const s = String(status || '').toUpperCase();
  return s === 'LIVE' || s === 'HT' || s === 'HALFTIME' || s === 'IN_PROGRESS' || s === 'IN PROGRESS';
}

function isUpcomingStatus(status) {
  const s = String(status || '').toUpperCase();
  return s === 'UPCOMING' || s === 'SCHEDULED' || s === 'PRE' || s === 'TIMED';
}

function normalizeHomePayload(payload) {
  if (!payload || typeof payload !== 'object') {
    return {
      leagues: DEFAULT_LEAGUES,
      currentGames: [],
      upcomingGames: [],
      topPerformers: [],
      miniTable: [],
      leagueName: '',
      standingsSeason: null,
    };
  }

  const rawCurrent =
    Array.isArray(payload.currentGames) ? payload.currentGames
      : Array.isArray(payload.live) ? payload.live
        : Array.isArray(payload.current) ? payload.current
          : Array.isArray(payload.recent) ? payload.recent
            : [];

  const rawUpcoming =
    Array.isArray(payload.upcomingGames) ? payload.upcomingGames
      : Array.isArray(payload.upcoming) ? payload.upcoming
        : [];

  let currentGames = rawCurrent;
  let upcomingGames = rawUpcoming;

  if (currentGames.length === 0 && upcomingGames.length === 0 && Array.isArray(payload.games)) {
    currentGames = payload.games.filter((g) => isLiveStatus(g?.status));
    upcomingGames = payload.games.filter((g) => isUpcomingStatus(g?.status));
    if (currentGames.length === 0) {
      currentGames = payload.games.filter((g) => !isUpcomingStatus(g?.status));
    }
  }

  // Always show live matches first
  currentGames = [...currentGames].sort(
    (a, b) => (isLiveStatus(a?.status) ? 0 : 1) - (isLiveStatus(b?.status) ? 0 : 1)
  );

  const rawTable = payload.miniStandings ?? payload.miniTable ?? payload.table ?? payload.standings;
  let miniTable = [];
  if (Array.isArray(rawTable)) {
    miniTable = rawTable;
  } else if (rawTable && typeof rawTable === 'object') {
    miniTable = Array.isArray(rawTable.rows)
      ? rawTable.rows
      : Array.isArray(rawTable.table)
        ? rawTable.table
        : [];
  }

  const rawPerformers = payload.topPerformers ?? payload.performers ?? [];
  const topPerformers = Array.isArray(rawPerformers) ? rawPerformers : [];

  const rawDomesticLeagues = Array.isArray(payload.leagues)
    ? payload.leagues
    : Array.isArray(payload.leagues?.domestic)
      ? payload.leagues.domestic
      : [];
  const leagues = rawDomesticLeagues.length > 0
    ? rawDomesticLeagues.map((l) => ({
        ...l,
        label: l.label || l.shortName || l.name || l.slug,
      }))
    : DEFAULT_LEAGUES;

  const leagueName =
    (typeof payload.league === 'object' ? payload.league?.name : payload.leagueName) || '';

  return {
    leagues,
    currentGames,
    upcomingGames,
    topPerformers,
    miniTable,
    leagueName,
    standingsSeason: payload.standingsSeason || null,
    dataSource: payload.dataSource || '',
  };
}

function getTeamProps(game, side) {
  const obj = game?.[`${side}Team`];
  const name =
    (typeof obj === 'string' ? obj : obj?.name) ||
    game?.[`${side}Name`] ||
    game?.[side] ||
    (side === 'home' ? 'Home' : 'Away');
  const abbr =
    obj?.abbr ||
    obj?.shortName ||
    game?.[`${side}Abbr`] ||
    String(name).replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase();
  const color = obj?.color || game?.[`${side}Color`] || '';
  const logo = obj?.logo || game?.[`${side}Logo`] || '';
  const score = game?.[`${side}Score`] ?? obj?.score;
  return { name, abbr, color, logo, score };
}

function formatCardStatus(game, formatTime) {
  const s = String(game?.status || '').toUpperCase();
  if (s === 'HT' || s === 'HALFTIME') return { text: 'HT', cls: 'is-live', live: true };
  if (isLiveStatus(s)) {
    const min = game?.minute ?? game?.clock ?? game?.time;
    const text =
      min !== undefined && min !== null && min !== ''
        ? String(min).endsWith("'") || String(min).includes(':')
          ? String(min)
          : `${min}'`
        : 'LIVE';
    return { text, cls: 'is-live', live: true };
  }
  if (isUpcomingStatus(s)) {
    return {
      text: formatTime?.(game, { includeDay: true }) || game?.kickoffLabel || 'Upcoming',
      cls: 'is-upcoming',
      live: false,
    };
  }
  return { text: 'FT', cls: 'is-final', live: false };
}

function getFootballDetailTtl(status) {
  const s = String(status || '').toUpperCase();
  if (isFinalStatus(s)) return FINAL_TTL_MS;
  if (isLiveStatus(s)) return LIVE_TTL_MS;
  return UPCOMING_TTL_MS;
}

function readInitialFootballHome(leagueSlug) {
  const cached = getCached(getSportCacheKey(SPORT, `home_${leagueSlug}`), 30000);
  if (cached?.data) return cached.data;
  return peekCachedFetch(`/api/football/home?league=${encodeURIComponent(leagueSlug)}`);
}

function MatchCard({ game, isActive, onSelect, onPrefetch, formatTime }) {
  const home = getTeamProps(game, 'home');
  const away = getTeamProps(game, 'away');
  const status = formatCardStatus(game, formatTime);
  const upcoming = isUpcomingStatus(game?.status);

  const numHome = Number(home.score);
  const numAway = Number(away.score);
  const homeWins = !upcoming && Number.isFinite(numHome) && Number.isFinite(numAway) && numHome > numAway;
  const awayWins = !upcoming && Number.isFinite(numHome) && Number.isFinite(numAway) && numAway > numHome;

  return (
    <button
      type="button"
      id={`fb-match-card-${game.id}`}
      className={`unified-match-card ${isActive ? 'is-active' : ''}`}
      onClick={() => onSelect(game.id)}
      onMouseEnter={() => onPrefetch?.(game)}
      onFocus={() => onPrefetch?.(game)}
      aria-pressed={isActive}
    >
      <div className="unified-match-card-top">
        <span className="unified-match-card-label">
          {game.matchday ? `MD ${String(game.matchday).replace(/\D/g, '') || game.matchday}` : (game.leagueName || 'Match')}
        </span>
        <span className={`unified-match-card-status ${status.cls}`}>
          {status.live && <span className="unified-live-dot" aria-hidden="true" />}
          <span>{status.text}</span>
        </span>
      </div>

      {/* Home Row (Left/Top football convention) */}
      <div className="unified-match-card-row">
        <span className="unified-match-card-team">
          <FootballCrest abbr={home.abbr} name={home.name} color={home.color} logo={home.logo} size="sm" />
          <span className="unified-match-card-name">{home.name}</span>
        </span>
        <span className={`unified-match-card-score ${homeWins ? 'is-winner' : ''}`}>
          {upcoming ? '—' : (home.score ?? 0)}
        </span>
      </div>

      {/* Away Row */}
      <div className="unified-match-card-row">
        <span className="unified-match-card-team">
          <FootballCrest abbr={away.abbr} name={away.name} color={away.color} logo={away.logo} size="sm" />
          <span className="unified-match-card-name">{away.name}</span>
        </span>
        <span className={`unified-match-card-score ${awayWins ? 'is-winner' : ''}`}>
          {upcoming ? '—' : (away.score ?? 0)}
        </span>
      </div>
    </button>
  );
}

function FootballHome() {
  const { formatTime } = useTimezone();
  const [activeLeague, setActiveLeague] = useState('epl');
  const activeLeagueRef = useRef('epl');
  useEffect(() => {
    activeLeagueRef.current = activeLeague;
  }, [activeLeague]);
  const [homeData, setHomeData] = useState(() => {
    return normalizeHomePayload(readInitialFootballHome('epl'));
  });
  const homeDataRef = useRef(homeData);
  useEffect(() => {
    homeDataRef.current = homeData;
  }, [homeData]);
  const [loading, setLoading] = useState(() => !readInitialFootballHome('epl'));
  const [error, setError] = useState(null);
  const [selectedGameId, setSelectedGameId] = useState(() => {
    const norm = normalizeHomePayload(readInitialFootballHome('epl'));
    return norm.currentGames[0]?.id || norm.upcomingGames[0]?.id || null;
  });
  const [activeTab, setActiveTab] = useState('overview');
  const [scoreboardView, setScoreboardView] = useState('current');
  const [gameDetailsById, setGameDetailsById] = useState(() => {
    const norm = normalizeHomePayload(readInitialFootballHome('epl'));
    const firstId = norm.currentGames[0]?.id || norm.upcomingGames[0]?.id || null;
    const cachedDetail = firstId ? peekCachedFetch(`/api/football/games/${encodeURIComponent(firstId)}`) : null;
    return cachedDetail && typeof cachedDetail === 'object'
      ? { [firstId]: cachedDetail.game ? { ...cachedDetail.game, ...cachedDetail } : cachedDetail }
      : {};
  });
  const [loadingDetailId, setLoadingDetailId] = useState(null);
  const [selectedPlayer, setSelectedPlayer] = useState(null);
  const [streamDelay, setStreamDelay] = useStreamDelay();
  const [livePollState, setLivePollState] = useState({ gameId: null, tick: 0 });
  const hasPolledOnceRef = useRef(false);
  const lastDetailFetchAtRef = useRef(0);
  const prefetchedGamesRef = useRef(new Set());
  const selectedGameIdRef = useRef(selectedGameId);
  const hasLiveInLeagueRef = useRef(false);
  const activeGameStatusRef = useRef(null);

  useEffect(() => {
    selectedGameIdRef.current = selectedGameId;
  }, [selectedGameId]);

  const prefetchMatch = useCallback((game) => {
    if (!game || !game.id) return;
    const statusUpper = String(game.status || '').toUpperCase();
    if (isUpcomingStatus(statusUpper)) return;
    const key = `${game.id}:${statusUpper}`;
    if (prefetchedGamesRef.current.has(key)) return;
    prefetchedGamesRef.current.add(key);

    prefetchCachedFetch(`/api/football/games/${encodeURIComponent(game.id)}`, {
      ttlMs: getFootballDetailTtl(statusUpper),
    });
  }, []);

  const applyHomeResponse = useCallback((leagueSlug, payload, { preserveSelection = true } = {}) => {
    const normalized = normalizeHomePayload(payload);
    const prev = homeDataRef.current;
    const prevCount = prev.currentGames.length + prev.upcomingGames.length;
    const nextCount = normalized.currentGames.length + normalized.upcomingGames.length;
    const prevIsLiveSource = prev.dataSource && prev.dataSource !== 'mock';
    const nextIsMockFallback = normalized.dataSource === 'mock';
    if (
      preserveSelection &&
      prevCount > 0 &&
      prevIsLiveSource &&
      (nextIsMockFallback || nextCount === 0)
    ) {
      setError(null);
      setLoading(false);
      return;
    }

    setCached(getSportCacheKey(SPORT, `home_${leagueSlug}`), payload);
    homeDataRef.current = normalized;
    setHomeData(normalized);
    setError(null);
    setLoading(false);

    const allGames = [...normalized.currentGames, ...normalized.upcomingGames];
    const currentSelectedId = selectedGameIdRef.current;
    let nextSelectedId = currentSelectedId;
    if (allGames.length > 0 && normalized.dataSource !== 'mock') {
      if (!(preserveSelection && currentSelectedId && allGames.some((g) => g.id === currentSelectedId))) {
        nextSelectedId = normalized.currentGames[0]?.id || normalized.upcomingGames[0]?.id || null;
      }
    } else if (!preserveSelection && allGames.length > 0) {
      nextSelectedId = normalized.currentGames[0]?.id || normalized.upcomingGames[0]?.id || null;
    } else {
      nextSelectedId = currentSelectedId || normalized.currentGames[0]?.id || normalized.upcomingGames[0]?.id || null;
    }

    if (nextSelectedId !== currentSelectedId) {
      setSelectedGameId(nextSelectedId);
      if (nextSelectedId) {
        const cachedDetail = peekCachedFetch(`/api/football/games/${encodeURIComponent(nextSelectedId)}`);
        if (cachedDetail && typeof cachedDetail === 'object') {
          setGameDetailsById((prevDetails) => (
            prevDetails[nextSelectedId]
              ? prevDetails
              : {
                  ...prevDetails,
                  [nextSelectedId]: cachedDetail.game ? { ...cachedDetail.game, ...cachedDetail } : cachedDetail,
                }
          ));
        }
      }
    }

    const nextActiveGame = allGames.find((g) => g.id === nextSelectedId);
    const shouldRefreshLiveDetail =
      hasPolledOnceRef.current &&
      nextSelectedId &&
      nextSelectedId === currentSelectedId &&
      isLiveStatus(nextActiveGame?.status) &&
      Date.now() - lastDetailFetchAtRef.current >= 1000;

    hasPolledOnceRef.current = true;
    activeGameStatusRef.current = nextActiveGame?.status ?? null;
    if (shouldRefreshLiveDetail) {
      setLivePollState((prevState) => ({ gameId: nextSelectedId, tick: prevState.tick + 1 }));
    }

    // Eagerly prefetch top 2 other LIVE/FINAL matches
    allGames
      .filter((g) => g.id !== nextSelectedId && !isUpcomingStatus(g.status))
      .sort((a, b) => (isLiveStatus(a.status) ? 0 : 1) - (isLiveStatus(b.status) ? 0 : 1))
      .slice(0, 2)
      .forEach(prefetchMatch);
  }, [prefetchMatch]);

  const fetchLeagueHome = useCallback(async () => {
    const slug = activeLeague;
    const url = `/api/football/home?league=${encodeURIComponent(slug)}`;
    const shouldForce = hasPolledOnceRef.current && hasLiveInLeagueRef.current;
    const data = await cachedFetch(url, {
      force: shouldForce,
      ttlMs: LIVE_TTL_MS,
      swr: !shouldForce,
      onRevalidate: (fresh) => {
        if (activeLeagueRef.current === slug) {
          applyHomeResponse(slug, fresh, { preserveSelection: true });
        }
      },
    });
    return { leagueSlug: slug, data };
  }, [activeLeague, applyHomeResponse]);

  const handlePollData = useCallback((result) => {
    if (!result || result.leagueSlug !== activeLeagueRef.current) return;
    applyHomeResponse(result.leagueSlug, result.data, { preserveSelection: true });
  }, [applyHomeResponse]);

  const hasLiveInLeague = useMemo(
    () => homeData.currentGames.some((g) => isLiveStatus(g?.status)),
    [homeData.currentGames]
  );
  useEffect(() => {
    hasLiveInLeagueRef.current = hasLiveInLeague;
  }, [hasLiveInLeague]);

  const { refetch } = useSportPolling(fetchLeagueHome, {
    sport: SPORT,
    isLive: hasLiveInLeague,
    delaySeconds: streamDelay,
    onData: handlePollData,
  });

  const handleLeagueSelect = useCallback((nextSlug) => {
    if (nextSlug === activeLeague) return;
    activeLeagueRef.current = nextSlug;
    hasPolledOnceRef.current = false;
    setActiveLeague(nextSlug);
    setError(null);
    const cachedData = readInitialFootballHome(nextSlug);
    if (cachedData) {
      const normalized = normalizeHomePayload(cachedData);
      homeDataRef.current = normalized;
      setHomeData(normalized);
      const firstId = normalized.currentGames[0]?.id || normalized.upcomingGames[0]?.id || null;
      selectedGameIdRef.current = firstId;
      setSelectedGameId(firstId);
      setLoading(false);
    } else {
      const empty = normalizeHomePayload(null);
      homeDataRef.current = empty;
      setHomeData(empty);
      selectedGameIdRef.current = null;
      setSelectedGameId(null);
      setLoading(true);
    }
    // Single network fetch is handled automatically by useSportPolling when activeLeague changes.
  }, [activeLeague]);

  const allGames = useMemo(
    () => [...homeData.currentGames, ...homeData.upcomingGames],
    [homeData.currentGames, homeData.upcomingGames]
  );

  const summaryGame = useMemo(
    () => allGames.find((g) => g.id === selectedGameId) || homeData.currentGames[0] || homeData.upcomingGames[0] || null,
    [allGames, selectedGameId, homeData.currentGames, homeData.upcomingGames]
  );

  const activeGameId = summaryGame?.id ?? null;

  useEffect(() => {
    activeGameStatusRef.current = summaryGame?.status ?? null;
  }, [summaryGame?.status]);

  // Fetch full detail for selected match (and refresh LIVE matches on poll tick)
  useEffect(() => {
    if (!activeGameId) return undefined;
    const controller = new AbortController();
    let cancelled = false;
    const requestedId = activeGameId;
    const statusUpper = String(activeGameStatusRef.current || '').toUpperCase();
    const isActiveLiveMatch = isLiveStatus(statusUpper);
    const isForcedLiveRefresh =
      isActiveLiveMatch &&
      livePollState.gameId === requestedId &&
      livePollState.tick > 0;
    const detailTtl = getFootballDetailTtl(statusUpper);
    lastDetailFetchAtRef.current = Date.now();

    const timer = setTimeout(() => {
      if (!cancelled) setLoadingDetailId(requestedId);
    }, 0);

    cachedFetch(`/api/football/games/${encodeURIComponent(requestedId)}`, {
      force: isForcedLiveRefresh,
      ttlMs: detailTtl,
      swr: !isForcedLiveRefresh,
      signal: controller.signal,
      onRevalidate: (fresh) => {
        if (cancelled || !fresh || typeof fresh !== 'object') return;
        setGameDetailsById((prev) => ({
          ...prev,
          [requestedId]: fresh.game ? { ...fresh.game, ...fresh } : fresh,
        }));
      },
    })
      .then((detail) => {
        if (cancelled || !detail || typeof detail !== 'object') return;
        setGameDetailsById((prev) => ({
          ...prev,
          [requestedId]: detail.game ? { ...detail.game, ...detail } : detail,
        }));
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) {
          setLoadingDetailId((prev) => (prev === requestedId ? null : prev));
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, [activeGameId, livePollState]);

  const activeDetail = activeGameId ? gameDetailsById[activeGameId] : null;
  const activeGame = useMemo(() => {
    if (!summaryGame) return null;
    if (!activeDetail) return summaryGame;
    return {
      ...summaryGame,
      ...activeDetail,
      stats: activeDetail.stats ?? activeDetail.teamStats ?? summaryGame.stats,
      lineups: activeDetail.lineups ?? summaryGame.lineups,
      events: activeDetail.events ?? activeDetail.timeline ?? summaryGame.events,
      topPerformers: activeDetail.topPerformers ?? activeDetail.performers ?? summaryGame.topPerformers,
    };
  }, [summaryGame, activeDetail]);

  const activeIsLive = isLiveStatus(activeGame?.status);

  const { ratings: liveRatings, lastDeltas } = useLiveRatings(activeGameId, {
    sport: 'football',
    isLive: activeIsLive,
    isFinal: isFinalStatus(activeGame?.status),
    enabled: Boolean(activeGameId && !isUpcomingStatus(activeGame?.status)),
  });

  const activeLeagueMeta = useMemo(
    () => homeData.leagues.find((l) => l.slug === activeLeague) || DEFAULT_LEAGUES[0],
    [homeData.leagues, activeLeague]
  );

  const activeLeagueTitle = homeData.leagueName || activeLeagueMeta?.name || activeLeagueMeta?.label || 'Premier League';

  const sidebarPerformers = useMemo(() => {
    if (!activeGame || isUpcomingStatus(activeGame?.status)) {
      return [];
    }
    const pool = [];
    const seen = new Set();
    const pushPlayer = (p, teamName = '', teamColor = '', teamAltColor = '') => {
      if (!p || typeof p !== 'object') return;
      const key = String(p.id ?? p.player_id ?? p.playerId ?? p.name ?? '').toLowerCase();
      if (!key || seen.has(key)) return;
      seen.add(key);
      pool.push({
        ...p,
        team: p.team || p.teamName || teamName,
        teamName: p.teamName || p.team || teamName,
        color: teamColor || p.color || p.teamColor,
        altColor: teamAltColor || p.altColor || p.teamAltColor || '',
      });
    };

    // Pool full lineups from the active match first so all 11 pitch positions fill with best ratings
    const lu = activeGame?.lineups;
    if (lu && typeof lu === 'object') {
      const kitColors = resolveMatchKitColors(activeGame);
      const sides = [
        ['home', activeGame?.home || '', kitColors.home, kitColors.homeAlt],
        ['away', activeGame?.away || '', kitColors.away, kitColors.awayAlt],
      ];
      for (const [side, tName, tColor, tAlt] of sides) {
        const sObj = lu[side];
        if (!sObj) continue;
        if (Array.isArray(sObj)) {
          for (const p of sObj) pushPlayer(p, tName, tColor, tAlt);
          continue;
        }
        const starters = sObj.starters || sObj.starting || sObj.startingXI || [];
        const bench = sObj.bench || sObj.substitutes || [];
        const { nodes } = layoutLineupOnPitch(starters, sObj.formation || '');
        const tacticalPosById = new Map();
        const tacticalPosByName = new Map();
        for (const n of nodes) {
          const pid = n.player?.id ?? n.player?.player_id ?? n.player?.playerId;
          if (pid != null) tacticalPosById.set(String(pid), n.posLabel);
          if (n.player?.name) tacticalPosByName.set(String(n.player.name).toLowerCase(), n.posLabel);
        }
        for (const p of starters) {
          const pid = p?.id ?? p?.player_id ?? p?.playerId;
          const tacticalPos =
            (pid != null ? tacticalPosById.get(String(pid)) : undefined) ||
            (p?.name ? tacticalPosByName.get(String(p.name).toLowerCase()) : undefined);
          pushPlayer(tacticalPos ? { ...p, tacticalPos } : p, tName, tColor, tAlt);
        }
        for (const p of bench) {
          pushPlayer(p, tName, tColor, tAlt);
        }
      }
    }

    const matchPerformers = activeGame?.topPerformers || activeGame?.performers;
    if (Array.isArray(matchPerformers)) {
      for (const p of matchPerformers) pushPlayer(p);
    }
    // Only fall back to league-level performers when the active match has no lineup pool
    // so mock league players cannot displace real players from a live/final match.
    if (pool.length === 0 && Array.isArray(homeData.topPerformers)) {
      for (const p of homeData.topPerformers) pushPlayer(p);
    }

    return pool;
  }, [activeGame, homeData.topPerformers]);

  const handleSelectPlayer = useCallback((player, teamName) => {
    setSelectedPlayer({ player, teamName });
  }, []);

  const liveCount = homeData.currentGames.filter((g) => isLiveStatus(g?.status)).length;
  const showingRecentResults =
    homeData.currentGames.length > 0 &&
    homeData.currentGames.every((g) => {
      const s = String(g?.status || '').toUpperCase();
      return s === 'FINAL' || s === 'FT' || s === 'AET' || s === 'PEN' || s === 'COMPLETED';
    });

  return (
    <main className="fb-page">
      {/* Sub-Nav Toggle & League Bar */}
      <nav className="unified-subnav" aria-label="Football fixture view and leagues">
        <div className="container unified-subnav-inner">
          <div className="unified-tab-group" role="tablist" aria-label="Fixture view">
            <button
              type="button"
              role="tab"
              id="fb-toggle-current-btn"
              aria-selected={scoreboardView === 'current'}
              className={`unified-tab-btn ${scoreboardView === 'current' ? 'is-active' : ''}`}
              onClick={() => setScoreboardView('current')}
            >
              {liveCount > 0 && <span className="unified-live-dot" aria-hidden="true" />}
              <span>{showingRecentResults ? 'Recent Results' : 'Current Games'}</span>
              <span className={`unified-tab-count ${liveCount > 0 ? 'is-live' : ''}`}>
                {homeData.currentGames.length}
              </span>
            </button>
            <button
              type="button"
              role="tab"
              id="fb-toggle-upcoming-btn"
              aria-selected={scoreboardView === 'upcoming'}
              className={`unified-tab-btn ${scoreboardView === 'upcoming' ? 'is-active' : ''}`}
              onClick={() => setScoreboardView('upcoming')}
            >
              <span>Upcoming Games</span>
              <span className="unified-tab-count">{homeData.upcomingGames.length}</span>
            </button>
          </div>

          <aside className="fb-league-rail" aria-label="Football leagues">
            <FootballLeagueBar
              leagues={DEFAULT_LEAGUES}
              activeLeague={activeLeague}
              onSelect={handleLeagueSelect}
              idPrefix="fb-league"
              ariaLabel="Switch football league"
            />
          </aside>
        </div>
      </nav>

      {/* Scoreboard Matchups Carousel Bar */}
      <section className="unified-scoreboard-bar" aria-label="Football live and upcoming fixtures">
        <div className="container">
          <div className="unified-scoreboard-header">
            <span className="unified-scoreboard-title">
              {scoreboardView === 'upcoming'
                ? `${activeLeagueTitle} • Upcoming Games`
                : `${activeLeagueTitle} • ${showingRecentResults ? 'Recent Results' : 'Current Games'}`}
            </span>
            <span className="unified-scoreboard-hint">
              Select a match to view live stats, lineups &amp; ratings
            </span>
          </div>

          <div className="unified-scoreboard-list">
            {scoreboardView === 'current' ? (
              loading && homeData.currentGames.length === 0 ? (
                Array.from({ length: 5 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="fb-skeleton-block unified-match-card-skeleton"
                    style={{ '--skel-i': idx }}
                    aria-hidden="true"
                  />
                ))
              ) : homeData.currentGames.length > 0 ? (
                homeData.currentGames.map((game) => (
                  <MatchCard
                    key={game.id}
                    game={game}
                    isActive={game.id === activeGameId}
                    onSelect={setSelectedGameId}
                    onPrefetch={prefetchMatch}
                    formatTime={formatTime}
                  />
                ))
              ) : (
                <div className="unified-scoreboard-empty">
                  No recent or live {activeLeagueTitle} matches right now. Click Upcoming Games to see scheduled fixtures.
                </div>
              )
            ) : loading && homeData.upcomingGames.length === 0 ? (
              Array.from({ length: 5 }).map((_, idx) => (
                <div
                  key={idx}
                  className="fb-skeleton-block unified-match-card-skeleton"
                  style={{ '--skel-i': idx }}
                  aria-hidden="true"
                />
              ))
            ) : homeData.upcomingGames.length > 0 ? (
              homeData.upcomingGames.map((game) => (
                <MatchCard
                  key={game.id}
                  game={game}
                  isActive={game.id === activeGameId}
                  onSelect={setSelectedGameId}
                  onPrefetch={prefetchMatch}
                  formatTime={formatTime}
                />
              ))
            ) : (
              <div className="unified-scoreboard-empty">
                No upcoming {activeLeagueTitle} fixtures available.
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Match Center 8/4 Grid */}
      <section className="fb-main container">
        {error && allGames.length === 0 ? (
          <div className="fb-card fb-empty-state">
            <h3>Could Not Load {activeLeagueTitle}</h3>
            <p>{error}</p>
            <button type="button" className="fb-retry-btn" onClick={() => refetch()}>
              Retry
            </button>
          </div>
        ) : (
          <div className="fb-workspace-grid">
            {/* Left 8 Columns */}
            <div className="fb-workspace-left">
              {activeGame ? (
                <FootballScorebugHero
                  game={activeGame}
                  showDetailLink={Boolean(activeGameId)}
                />
              ) : loading ? (
                <LoadingState
                  variant="detail"
                  tone="football"
                  label="Loading fixtures and live telemetry…"
                />
              ) : (
                <div className="fb-card fb-empty-state">
                  <h3>{activeLeagueTitle} Match Center</h3>
                  <p>
                    Select any match above to inspect live stats, lineups, CIR ratings, and match events.
                  </p>
                </div>
              )}

              {/* Segmented Tabs */}
              <div className="fb-tabs-nav" role="tablist" aria-label="Match Center views">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'overview'}
                  className={`fb-tab-btn ${activeTab === 'overview' ? 'is-active' : ''}`}
                  id="fb-tab-overview"
                  onClick={() => setActiveTab('overview')}
                >
                  Overview &amp; Stats
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'lineups'}
                  className={`fb-tab-btn ${activeTab === 'lineups' ? 'is-active' : ''}`}
                  id="fb-tab-lineups"
                  onClick={() => setActiveTab('lineups')}
                >
                  Lineups &amp; Ratings
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'events'}
                  className={`fb-tab-btn ${activeTab === 'events' ? 'is-active' : ''}`}
                  id="fb-tab-events"
                  onClick={() => setActiveTab('events')}
                >
                  Match Events
                  {activeIsLive && <span className="fb-live-dot" aria-hidden="true" />}
                </button>
              </div>

              {activeGame && activeTab === 'overview' && (
                <FootballMatchStats
                  game={activeGame}
                  stats={activeGame.stats}
                  loading={loadingDetailId === activeGameId}
                />
              )}

              {activeGame && activeTab === 'lineups' && (
                <FootballLineups
                  game={activeGame}
                  lineups={activeGame.lineups}
                  liveRatings={liveRatings}
                  lastDeltas={lastDeltas}
                  onSelectPlayer={handleSelectPlayer}
                  loading={loadingDetailId === activeGameId}
                />
              )}

              {activeGame && activeTab === 'events' && (
                <FootballEventsTimeline
                  game={activeGame}
                  events={activeGame.events}
                  loading={loadingDetailId === activeGameId}
                />
              )}
            </div>

            {/* Right 4 Columns */}
            <aside className="fb-workspace-right" aria-label="Match Center sidebar">
              <FootballTopPerformers
                performers={sidebarPerformers}
                liveRatings={liveRatings}
                lastDeltas={lastDeltas}
                onSelectPlayer={handleSelectPlayer}
                sublabel={activeIsLive ? 'LIVE RATINGS' : 'TOP RATED'}
                loading={loading && sidebarPerformers.length === 0}
              />

              <FootballMiniTable
                table={homeData.miniTable}
                leagueName={homeData.standingsSeason ? `${activeLeagueTitle} (${homeData.standingsSeason})` : activeLeagueTitle}
                loading={loading && homeData.miniTable.length === 0}
              />

              {/* Anti-Spoiler Delay Card */}
              <div className="fb-delay-card">
                <div className="fb-delay-header">
                  <span className="fb-delay-title">
                    <span className="fb-live-dot" aria-hidden="true" />
                    <span>Anti-Spoiler Delay</span>
                  </span>
                  <span className="fb-delay-value">
                    {streamDelay === 0 ? '0s (Live)' : `+${streamDelay}s Delay`}
                  </span>
                </div>
                <p className="fb-delay-desc">
                  Buffer live scores and events to match your TV or streaming broadcast delay.
                </p>
                <input
                  type="range"
                  min="0"
                  max="60"
                  step="5"
                  value={streamDelay}
                  aria-label="Anti-Spoiler Delay in seconds"
                  onChange={(e) => setStreamDelay(Number(e.target.value))}
                  className="fb-delay-slider"
                />
              </div>
            </aside>
          </div>
        )}
      </section>

      {selectedPlayer && (
        <PlayerModal
          player={selectedPlayer.player}
          teamName={selectedPlayer.teamName}
          sport="football"
          gameId={activeGameId}
          matchStatus={activeGame?.status}
          onClose={() => setSelectedPlayer(null)}
        />
      )}
    </main>
  );
}

export default FootballHome;
