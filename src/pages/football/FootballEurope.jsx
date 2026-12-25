import { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import PageLayout from '../../components/PageLayout';
import LoadingState from '../../components/LoadingState';
import { FootballLeagueBar, FootballCrest, FootballDateStrip } from '../../components/football';
import { cachedResponseFetch, getCached, setCached, peekCachedFetch, STANDINGS_TTL_MS } from '../../utils/cache';
import { getDateInTimezone } from '../../utils/timezone';
import { useTimezone } from '../../context/useTimezone';
import './Football.css';

const EUROPE_COMPETITIONS = [
  { slug: 'ucl', label: 'Champions League', shortName: 'UCL', abbr: 'UCL', color: '#408a71' },
  { slug: 'uel', label: 'Europa League', shortName: 'UEL', abbr: 'UEL', color: '#e07b39' },
  { slug: 'uecl', label: 'Conference League', shortName: 'UECL', abbr: 'UECL', color: '#3b82f6' },
];

const STANDINGS_CACHE_TTL_MS = STANDINGS_TTL_MS;

function getCacheKey(compSlug) {
  return `football:standings:${compSlug}`;
}

function normalizeStandingsPayload(data) {
  if (!data || typeof data !== 'object' || data.error) return null;
  return {
    league: data.league || null,
    zones: Array.isArray(data.zones) ? data.zones : [],
    standings: Array.isArray(data.standings)
      ? data.standings
      : (Array.isArray(data) ? data : []),
    dataSource: data.dataSource || null,
    season: data.season || data.league?.season || null,
  };
}

function readInitialStandings(compSlug) {
  const cached = getCached(getCacheKey(compSlug), STANDINGS_CACHE_TTL_MS);
  if (cached?.data) return cached.data;
  return normalizeStandingsPayload(peekCachedFetch(`/api/football/standings/${encodeURIComponent(compSlug)}`));
}

function formatGoalDiff(gd, gf, ga) {
  if (gd !== undefined && gd !== null && gd !== '') {
    const num = Number(gd);
    if (!Number.isNaN(num)) return num > 0 ? `+${num}` : String(num);
    return String(gd);
  }
  const f = Number(gf);
  const a = Number(ga);
  if (!Number.isNaN(f) && !Number.isNaN(a)) {
    const diff = f - a;
    return diff > 0 ? `+${diff}` : String(diff);
  }
  return '0';
}

function sanitizeHexColor(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/^#+/, '');
  if (/^[0-9a-fA-F]{3}$/.test(cleaned) || /^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned}`;
  }
  return null;
}

function getUefaZoneFallbackColor(zoneKeyOrLabel) {
  const lower = String(zoneKeyOrLabel || '').toLowerCase();
  if (!lower) return null;
  if (lower.includes('playoff_unseeded') || lower.includes('unseeded')) {
    return '#b8860b';
  }
  if (
    lower.includes('round of 16') ||
    lower === 'r16' ||
    lower.includes('r16') ||
    lower.includes('automatic') ||
    lower.includes('knockout direct') ||
    lower.includes('champions') ||
    lower === 'ucl'
  ) {
    return '#408a71';
  }
  if (lower.includes('playoff') || lower.includes('play-off')) {
    return '#d9a441';
  }
  if (lower.includes('eliminated') || lower.includes('out') || lower.includes('relegation')) {
    return '#d64545';
  }
  return null;
}

function getLegendZoneColor(zone) {
  if (!zone || typeof zone !== 'object') return '#525252';
  return (
    sanitizeHexColor(zone.color) ||
    getUefaZoneFallbackColor(zone.key || zone.id || zone.label || zone.name) ||
    '#525252'
  );
}

function resolveRowZoneColor(row, zones, pos) {
  if (Array.isArray(zones)) {
    const rowZoneKey = String(row?.zone || '').trim().toLowerCase();
    const rowZoneLabel = String(row?.zoneLabel || '').trim().toLowerCase();
    for (const z of zones) {
      if (!z || typeof z !== 'object') continue;
      const zKey = String(z.key || z.id || z.zone || z.type || '').trim().toLowerCase();
      const zLabel = String(z.label || z.name || '').trim().toLowerCase();
      const matchByName =
        (rowZoneKey && (rowZoneKey === zKey || rowZoneKey === zLabel)) ||
        (rowZoneLabel && (rowZoneLabel === zLabel || rowZoneLabel === zKey));
      const from = z.from ?? z.minPos ?? z.start ?? null;
      const to = z.to ?? z.maxPos ?? z.end ?? null;
      const matchByRange =
        typeof from === 'number' && typeof to === 'number' && pos >= from && pos <= to;
      const matchByList =
        (Array.isArray(z.positions) && z.positions.includes(pos)) ||
        (Array.isArray(z.ranks) && z.ranks.includes(pos));

      if (matchByName || matchByRange || matchByList) {
        return getLegendZoneColor(z);
      }
    }
  }
  return sanitizeHexColor(row?.zoneColor) || getUefaZoneFallbackColor(row?.zoneLabel || row?.zone);
}

function getFormBadgeClass(result) {
  const r = String(result || '').toUpperCase();
  if (r === 'W') return 'is-win';
  if (r === 'L') return 'is-loss';
  return 'is-draw';
}

function normalizeFormChar(item) {
  if (item && typeof item === 'object') {
    return normalizeFormChar(item.result ?? item.outcome ?? item.value ?? '');
  }
  const s = String(item || '').trim().toUpperCase();
  if (s === 'W' || s === 'WIN') return 'W';
  if (s === 'D' || s === 'DRAW' || s === 'TIE') return 'D';
  if (s === 'L' || s === 'LOSS' || s === 'LOSE') return 'L';
  return null;
}

function normalizeFormList(form) {
  if (Array.isArray(form)) {
    return form.map(normalizeFormChar).filter(Boolean).slice(-5);
  }
  if (typeof form === 'string') {
    const cleaned = form.replace(/[^WDLwdl]/g, '').toUpperCase();
    return cleaned.split('').slice(-5);
  }
  return [];
}

function buildDateEntry(iso, todayStr, matchdayLabelByDate) {
  const [y, m, d] = iso.split('-').map(Number);
  const utcMidday = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  let weekday = '';
  let shortLabel = iso;
  try {
    weekday = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' }).format(utcMidday);
    shortLabel = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(utcMidday);
  } catch {
    // fallback
  }
  return {
    date: iso,
    weekday,
    shortLabel,
    matchdayLabel: matchdayLabelByDate.get(iso) || '',
    isToday: iso === todayStr,
    isPast: iso < todayStr,
    isUpcoming: iso > todayStr,
  };
}

function normalizeFixtureStatus(rawStatus) {
  const s = String(rawStatus || '').trim().toUpperCase();
  if (s === 'LIVE' || s === 'HT' || s === 'HALFTIME' || s === 'IN_PLAY' || s === 'IN_PROGRESS' || /^\d+['+]/.test(s)) {
    return 'LIVE';
  }
  if (s === 'FINAL' || s === 'FT' || s === 'AET' || s === 'PEN' || s === 'FINISHED' || s === 'COMPLETED') {
    return 'FINAL';
  }
  return 'UPCOMING';
}

function extractGamesList(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.games)) return payload.games;
  if (Array.isArray(payload?.matches)) return payload.matches;
  if (Array.isArray(payload?.data)) return payload.data;
  return [];
}

function FootballEurope() {
  const { timezone, timezoneAbbr, formatDate, formatTime, formatDateTime } = useTimezone();
  const todayStr = useMemo(() => getDateInTimezone(0, timezone), [timezone]);

  const [activeComp, setActiveComp] = useState('ucl');
  const [activeView, setActiveView] = useState('standings');
  const [dataByComp, setDataByComp] = useState(() => {
    const initial = readInitialStandings('ucl');
    return initial ? { ucl: initial } : {};
  });
  const [errorByComp, setErrorByComp] = useState({});
  const [loadingComp, setLoadingComp] = useState(() => (readInitialStandings('ucl') ? null : 'ucl'));
  const [retryCount, setRetryCount] = useState(0);

  // Matchdays state (past & future fixtures for UCL, UEL, UECL)
  const [matchdaysByComp, setMatchdaysByComp] = useState({});
  const [matchdaysErrorByComp, setMatchdaysErrorByComp] = useState({});
  const [selectedDateByComp, setSelectedDateByComp] = useState({});
  const [gamesByKey, setGamesByKey] = useState({});
  const [gamesErrorByKey, setGamesErrorByKey] = useState({});

  useEffect(() => {
    const cacheKey = getCacheKey(activeComp);
    const cached = getCached(cacheKey, STANDINGS_CACHE_TTL_MS);
    if (retryCount === 0 && cached && !cached.isStale && cached.data) {
      return undefined;
    }

    let isMounted = true;
    const url = `/api/football/standings/${encodeURIComponent(activeComp)}`;

    cachedResponseFetch(url, {
      force: retryCount > 0,
      ttlMs: STANDINGS_TTL_MS,
      swr: retryCount === 0,
      onRevalidate: (fresh) => {
        if (!isMounted) return;
        const norm = normalizeStandingsPayload(fresh);
        if (!norm) return;
        setDataByComp((prev) => ({ ...prev, [activeComp]: norm }));
        setCached(cacheKey, norm);
      },
    })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP error ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (!isMounted) return;
        const normalized = normalizeStandingsPayload(data);
        if (!normalized) {
          throw new Error(data?.error || 'Failed to load competition standings');
        }
        setDataByComp((prev) => ({ ...prev, [activeComp]: normalized }));
        setErrorByComp((prev) => ({ ...prev, [activeComp]: null }));
        setCached(cacheKey, normalized);
        setLoadingComp((cur) => (cur === activeComp ? null : cur));
      })
      .catch((err) => {
        if (!isMounted) return;
        console.error('Failed to fetch European competition standings:', err);
        if (!cached?.data) {
          setErrorByComp((prev) => ({
            ...prev,
            [activeComp]: err.message || 'Unable to load European competition standings right now.',
          }));
        }
        setLoadingComp((cur) => (cur === activeComp ? null : cur));
      });

    return () => {
      isMounted = false;
    };
  }, [activeComp, retryCount]);

  // Fetch matchdays calendar when user opens Matchdays view
  useEffect(() => {
    if (activeView !== 'matchdays') return undefined;
    if (matchdaysByComp[activeComp]) return undefined;

    let isMounted = true;

    cachedResponseFetch(`/api/football/matchdays/${encodeURIComponent(activeComp)}`, {
      ttlMs: STANDINGS_TTL_MS,
      swr: true,
    })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP error ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (!isMounted) return;
        setMatchdaysByComp((prev) => ({ ...prev, [activeComp]: data || { dates: [], matchdays: [] } }));
        setMatchdaysErrorByComp((prev) => (prev[activeComp] ? { ...prev, [activeComp]: null } : prev));
      })
      .catch((err) => {
        if (!isMounted) return;
        console.error('Failed to fetch European matchdays:', err);
        setMatchdaysByComp((prev) => ({ ...prev, [activeComp]: { dates: [], matchdays: [] } }));
        setMatchdaysErrorByComp((prev) => ({
          ...prev,
          [activeComp]: err.message || 'Unable to load matchdays right now.',
        }));
      });

    return () => {
      isMounted = false;
    };
  }, [activeView, activeComp, matchdaysByComp]);

  const matchdayData = matchdaysByComp[activeComp] || null;
  const dateEntries = useMemo(() => {
    const rawDates = Array.isArray(matchdayData?.dates) ? matchdayData.dates : [];
    const labelMap = new Map();
    if (Array.isArray(matchdayData?.matchdays)) {
      for (const md of matchdayData.matchdays) {
        if (!md || !Array.isArray(md.dates)) continue;
        for (const d of md.dates) {
          if (md.label) labelMap.set(d, md.label);
        }
      }
    }
    return rawDates
      .filter((iso) => typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(iso))
      .sort((a, b) => a.localeCompare(b))
      .map((iso) => buildDateEntry(iso, todayStr, labelMap));
  }, [matchdayData, todayStr]);

  const defaultDate = useMemo(() => {
    if (dateEntries.length === 0) return null;
    const todayEntry = dateEntries.find((d) => d.date === todayStr);
    if (todayEntry) return todayEntry.date;
    const nextFuture = dateEntries.find((d) => d.date > todayStr);
    if (nextFuture) return nextFuture.date;
    return dateEntries[dateEntries.length - 1].date;
  }, [dateEntries, todayStr]);

  const selectedDate = selectedDateByComp[activeComp] || defaultDate;
  const gamesKey = selectedDate ? `${activeComp}:${selectedDate}` : null;

  // Fetch games for selected matchday date
  useEffect(() => {
    if (activeView !== 'matchdays' || !selectedDate || !gamesKey) return undefined;
    if (gamesByKey[gamesKey] !== undefined || gamesErrorByKey[gamesKey]) return undefined;

    let isMounted = true;

    cachedResponseFetch(
      `/api/football/games?league=${encodeURIComponent(activeComp)}&date=${encodeURIComponent(selectedDate)}`,
      { ttlMs: 30 * 1000, swr: true }
    )
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP error ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (!isMounted) return;
        setGamesByKey((prev) => ({ ...prev, [gamesKey]: extractGamesList(data) }));
        setGamesErrorByKey((prev) => (prev[gamesKey] ? { ...prev, [gamesKey]: null } : prev));
      })
      .catch((err) => {
        if (!isMounted) return;
        console.error('Failed to fetch European matchday fixtures:', err);
        setGamesErrorByKey((prev) => ({
          ...prev,
          [gamesKey]: err.message || 'Unable to load fixtures for this matchday.',
        }));
      });

    return () => {
      isMounted = false;
    };
  }, [activeView, activeComp, selectedDate, gamesKey, gamesByKey, gamesErrorByKey]);

  const currentData = dataByComp[activeComp] ?? readInitialStandings(activeComp) ?? null;
  const error = errorByComp[activeComp] || null;
  const loading = loadingComp === activeComp || (!currentData && !error);

  const standings = useMemo(
    () => (Array.isArray(currentData?.standings) ? currentData.standings : []),
    [currentData]
  );
  const zones = useMemo(
    () => (Array.isArray(currentData?.zones) ? currentData.zones : []),
    [currentData]
  );

  const activeCompMeta =
    EUROPE_COMPETITIONS.find((c) => c.slug === activeComp) || EUROPE_COMPETITIONS[0];

  const handleSelectComp = (slug) => {
    if (slug === activeComp) return;
    const cached = getCached(getCacheKey(slug), STANDINGS_CACHE_TTL_MS);
    const hasFreshCache = Boolean(cached && !cached.isStale && cached.data);
    setActiveComp(slug);
    setErrorByComp((prev) => ({ ...prev, [slug]: null }));
    setLoadingComp(hasFreshCache ? null : slug);
  };

  const handleRetry = () => {
    setErrorByComp((prev) => ({ ...prev, [activeComp]: null }));
    setLoadingComp(activeComp);
    setRetryCount((c) => c + 1);
  };

  const handleSelectDate = (iso) => {
    const key = `${activeComp}:${iso}`;
    setGamesErrorByKey((prev) => (prev[key] ? { ...prev, [key]: null } : prev));
    setSelectedDateByComp((prev) => ({ ...prev, [activeComp]: iso }));
  };

  const selectedIndex = selectedDate ? dateEntries.findIndex((d) => d.date === selectedDate) : -1;
  const prevDate = selectedIndex > 0 ? dateEntries[selectedIndex - 1].date : null;
  const nextDate =
    selectedIndex >= 0 && selectedIndex < dateEntries.length - 1
      ? dateEntries[selectedIndex + 1].date
      : null;

  const loadingMatchdays = activeView === 'matchdays' && !matchdaysByComp[activeComp];
  const dayGames = gamesKey ? (gamesByKey[gamesKey] || []) : [];
  const gamesError = (gamesKey && gamesErrorByKey[gamesKey]) || matchdaysErrorByComp[activeComp] || null;
  const isLoadingDayGames = activeView === 'matchdays' && Boolean(gamesKey) && gamesByKey[gamesKey] === undefined && !gamesErrorByKey[gamesKey];

  return (
    <PageLayout
      title="European Competitions"
      subtitle="UEFA Champions League, Europa League & Conference League standings and matchdays"
      icon="⭐"
      accentColor="#408a71"
    >
      <FootballLeagueBar
        leagues={EUROPE_COMPETITIONS}
        activeLeague={activeComp}
        onSelect={handleSelectComp}
        idPrefix="football-europe-comp"
        ariaLabel="Select UEFA European competition"
      />

      <div className="fb-europe-toolbar">
        <div className="fb-europe-view-toggle" role="tablist" aria-label="European competition view">
          <button
            type="button"
            role="tab"
            id="football-europe-view-standings"
            aria-selected={activeView === 'standings'}
            className={`fb-europe-view-btn ${activeView === 'standings' ? 'is-active' : ''}`}
            onClick={() => setActiveView('standings')}
          >
            Standings
          </button>
          <button
            type="button"
            role="tab"
            id="football-europe-view-matchdays"
            aria-selected={activeView === 'matchdays'}
            className={`fb-europe-view-btn ${activeView === 'matchdays' ? 'is-active' : ''}`}
            onClick={() => setActiveView('matchdays')}
          >
            Matchdays
          </button>
        </div>

        {activeView === 'matchdays' && dateEntries.length > 0 && (
          <div className="fb-matchday-nav">
            <button
              type="button"
              className="fb-matchday-nav-btn"
              id="football-europe-prev-md"
              disabled={!prevDate}
              onClick={() => prevDate && handleSelectDate(prevDate)}
            >
              ← Prev
            </button>
            <button
              type="button"
              className="fb-matchday-nav-btn"
              id="football-europe-next-md"
              disabled={!nextDate}
              onClick={() => nextDate && handleSelectDate(nextDate)}
            >
              Next →
            </button>
          </div>
        )}
      </div>

      {activeView === 'standings' ? (
        loading ? (
          <div style={{ marginTop: '20px' }}>
            <LoadingState
              variant="table"
              count={10}
              tone="football"
              label={`Loading ${activeCompMeta.label} table...`}
            />
          </div>
        ) : error ? (
          <div className="empty-state" role="alert">
            <div className="empty-state-icon" aria-hidden="true">⚠️</div>
            <p className="empty-state-text">{error}</p>
            <button
              type="button"
              className="filter-tab active"
              style={{ marginTop: '16px' }}
              onClick={handleRetry}
              id="football-europe-retry-btn"
            >
              Retry
            </button>
          </div>
        ) : standings.length === 0 ? (
          <div className="empty-state">
            <div className="empty-state-icon">📋</div>
            <p className="empty-state-text">No standings available for {activeCompMeta.label}.</p>
          </div>
        ) : (
          <>
            <div className="data-table-wrapper" id="football-europe-table" style={{ marginTop: '20px' }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th style={{ width: '56px' }}>Pos</th>
                    <th>Club</th>
                    <th style={{ textAlign: 'center' }}>MP</th>
                    <th style={{ textAlign: 'center' }}>W</th>
                    <th style={{ textAlign: 'center' }}>D</th>
                    <th style={{ textAlign: 'center' }}>L</th>
                    <th style={{ textAlign: 'center' }}>GF</th>
                    <th style={{ textAlign: 'center' }}>GA</th>
                    <th style={{ textAlign: 'center' }}>GD</th>
                    <th style={{ textAlign: 'center' }}>Pts</th>
                    <th style={{ textAlign: 'right' }}>Form</th>
                  </tr>
                </thead>
                <tbody>
                  {standings.map((row, index) => {
                    const pos = row.pos ?? row.rank ?? row.position ?? index + 1;
                    const teamName = row.team || row.teamName || row.club || row.name || '';
                    const teamSlug = row.teamSlug || row.slug || '';
                    const teamAbbr = String(row.abbr || row.teamAbbr || teamName.slice(0, 3)).toUpperCase();
                    const teamColor = row.color || row.teamColor || '#408a71';
                    const mp = row.mp ?? row.played ?? row.matchesPlayed ?? 0;
                    const w = row.w ?? row.wins ?? 0;
                    const d = row.d ?? row.draws ?? 0;
                    const l = row.l ?? row.losses ?? 0;
                    const gf = row.gf ?? row.goalsFor ?? 0;
                    const ga = row.ga ?? row.goalsAgainst ?? 0;
                    const gdText = formatGoalDiff(row.gd ?? row.goalDiff ?? row.goalDifference, gf, ga);
                    const pts = row.pts ?? row.points ?? 0;
                    const formList = normalizeFormList(row.form);
                    const zoneColor = resolveRowZoneColor(row, zones, pos);
                    const gdNum = Number(gdText);

                    return (
                      <tr key={teamSlug || `${teamName}-${pos}`}>
                        <td
                          style={{
                            boxShadow: zoneColor ? `inset 3px 0 0 ${zoneColor}` : undefined,
                            fontFamily: 'var(--font-mono)',
                            fontWeight: 800,
                            color: '#e5e5e5',
                          }}
                        >
                          {pos}
                        </td>
                        <td className="team-name">
                          {teamSlug ? (
                            <Link
                              to={`/football/teams/${teamSlug}`}
                              state={{ from: 'europe', league: activeComp }}
                              className="td-team-link"
                              style={{ display: 'inline-flex', alignItems: 'center', gap: '10px' }}
                            >
                              <FootballCrest abbr={teamAbbr} name={teamName} color={teamColor} logo={row.logo || ''} size="sm" />
                              <span>{teamName}</span>
                            </Link>
                          ) : (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '10px' }}>
                              <FootballCrest abbr={teamAbbr} name={teamName} color={teamColor} logo={row.logo || ''} size="sm" />
                              <span>{teamName}</span>
                            </span>
                          )}
                        </td>
                        <td style={{ textAlign: 'center', fontFamily: 'var(--font-mono)' }}>{mp}</td>
                        <td style={{ textAlign: 'center', fontFamily: 'var(--font-mono)' }}>{w}</td>
                        <td style={{ textAlign: 'center', fontFamily: 'var(--font-mono)' }}>{d}</td>
                        <td style={{ textAlign: 'center', fontFamily: 'var(--font-mono)' }}>{l}</td>
                        <td style={{ textAlign: 'center', fontFamily: 'var(--font-mono)' }}>{gf}</td>
                        <td style={{ textAlign: 'center', fontFamily: 'var(--font-mono)' }}>{ga}</td>
                        <td
                          style={{
                            textAlign: 'center',
                            fontFamily: 'var(--font-mono)',
                            fontWeight: 700,
                            color: gdNum > 0 ? '#b0e4cc' : gdNum < 0 ? '#a3a3a3' : '#737373',
                          }}
                        >
                          {gdText}
                        </td>
                        <td
                          className="highlight"
                          style={{
                            textAlign: 'center',
                            color: '#ffffff',
                            fontSize: '0.95rem',
                          }}
                        >
                          {pts}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <div className="fb-form-list">
                            {formList.length > 0 ? (
                              formList.map((res, idx) => (
                                <span
                                  key={`${teamSlug || pos}-form-${idx}`}
                                  className={`fb-form-badge ${getFormBadgeClass(res)}`}
                                  aria-label={res === 'W' ? 'Win' : res === 'D' ? 'Draw' : 'Loss'}
                                >
                                  {res}
                                </span>
                              ))
                            ) : (
                              <span style={{ color: '#525252', fontFamily: 'var(--font-mono)' }}>—</span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {zones.length > 0 && (
              <div className="standings-legend" style={{ flexWrap: 'wrap' }} id="football-europe-legend">
                {zones.map((zone, idx) => {
                  const label = zone.label || zone.name || zone.key || `Zone ${idx + 1}`;
                  const color = getLegendZoneColor(zone);
                  const from = zone.from ?? zone.minPos ?? zone.start;
                  const to = zone.to ?? zone.maxPos ?? zone.end;
                  const rangeText =
                    typeof from === 'number' && typeof to === 'number'
                      ? (from === to ? ` (${from})` : ` (${from}-${to})`)
                      : '';
                  return (
                    <div className="legend-item" key={zone.key || zone.id || label}>
                      <span className="legend-color" style={{ background: color }} />
                      <span>{label}{rangeText}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )
      ) : (
        <div id="football-europe-matchdays" style={{ marginTop: '16px' }}>
          <div style={{ marginBottom: '20px' }}>
            <FootballDateStrip
              dates={dateEntries}
              selectedDate={selectedDate}
              todayDate={todayStr}
              timezoneAbbr={timezoneAbbr}
              onSelectDate={handleSelectDate}
              onJumpToday={(targetDate) => targetDate && handleSelectDate(targetDate)}
              loading={loadingMatchdays && dateEntries.length === 0}
            />
          </div>

          {loadingMatchdays || isLoadingDayGames ? (
            <LoadingState
              variant="games-grid"
              count={6}
              tone="football"
              label={`Loading ${activeCompMeta.label} fixtures...`}
            />
          ) : gamesError ? (
            <div className="empty-state" role="alert">
              <div className="empty-state-icon" aria-hidden="true">⚠️</div>
              <p className="empty-state-text">{gamesError}</p>
            </div>
          ) : dayGames.length === 0 ? (
            <div className="empty-state">
              <div className="empty-state-icon">📅</div>
              <p className="empty-state-text">
                {selectedDate
                  ? `No ${activeCompMeta.label} matches scheduled for ${selectedDate}.`
                  : `No ${activeCompMeta.label} matchdays available.`}
              </p>
            </div>
          ) : (
            <div className="data-cards" id="football-europe-games-list">
              {dayGames.map((game) => {
                const homeName = game.home || game.homeTeam || game.homeName || 'Home';
                const awayName = game.away || game.awayTeam || game.awayName || 'Away';
                const homeAbbr = String(game.homeAbbr || game.homeShort || homeName.slice(0, 3)).toUpperCase();
                const awayAbbr = String(game.awayAbbr || game.awayShort || awayName.slice(0, 3)).toUpperCase();
                const homeColor = game.homeColor || activeCompMeta.color;
                const awayColor = game.awayColor || '#285a48';
                const statusCat = normalizeFixtureStatus(game.status);
                const showScores = statusCat === 'FINAL' || statusCat === 'LIVE';
                const homeScore = game.homeScore ?? 0;
                const awayScore = game.awayScore ?? 0;
                const homeWon = showScores && Number(homeScore) > Number(awayScore);
                const awayWon = showScores && Number(awayScore) > Number(homeScore);
                const statusLabel =
                  statusCat === 'LIVE'
                    ? (game.minute ? `LIVE ${game.minute}'` : 'LIVE')
                    : statusCat === 'FINAL'
                      ? 'FT'
                      : (formatTime(game.isoDate || game.kickoff || game) || 'Scheduled');

                return (
                  <Link
                    to={`/football/games/${game.id}`}
                    className="data-card game-card game-card-link"
                    key={game.id}
                    id={`football-europe-game-${game.id}`}
                  >
                    <div
                      className="game-date fb-game-card-date"
                      style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}
                    >
                      <span>
                        {statusCat === 'UPCOMING'
                          ? formatDateTime(game.isoDate || game.kickoff || game, { includeWeekday: true, includeYear: true })
                          : formatDate(game.isoDate || game.kickoff || game, { includeWeekday: true, includeYear: true })}
                      </span>
                      {(game.matchday || game.round) && (
                        <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.68rem', color: '#a3a3a3' }}>
                          {game.round || `Matchday ${game.matchday}`}
                        </span>
                      )}
                    </div>

                    <div className="game-matchup">
                      <div className="game-team fb-game-card-team is-home" style={{ minWidth: 0 }}>
                        <FootballCrest abbr={homeAbbr} name={homeName} color={homeColor} logo={game.homeLogo || ''} size="md" />
                        <span className="game-team-name fb-game-card-team-name">{homeName}</span>
                      </div>

                      {showScores ? (
                        <div
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            flexShrink: 0,
                            padding: '4px 10px',
                            borderRadius: 'var(--radius-sm)',
                            background: '#111111',
                            border: '1px solid #1f1f1f',
                          }}
                        >
                          <span className={`game-score ${homeWon ? 'winner' : ''}`} style={{ fontSize: '1.15rem' }}>
                            {homeScore}
                          </span>
                          <span style={{ color: '#525252', fontWeight: 700, fontFamily: 'var(--font-mono)' }}>-</span>
                          <span className={`game-score ${awayWon ? 'winner' : ''}`} style={{ fontSize: '1.15rem' }}>
                            {awayScore}
                          </span>
                        </div>
                      ) : (
                        <span className="game-vs">vs</span>
                      )}

                      <div className="game-team fb-game-card-team is-away" style={{ minWidth: 0 }}>
                        <span className="game-team-name fb-game-card-team-name">{awayName}</span>
                        <FootballCrest abbr={awayAbbr} name={awayName} color={awayColor} logo={game.awayLogo || ''} size="md" />
                      </div>
                    </div>

                    <div className="game-meta" style={{ gap: '8px' }}>
                      <span className={`game-status ${statusCat.toLowerCase()}`}>{statusLabel}</span>
                      <span
                        className="game-arena"
                        style={{ flex: 1, textAlign: 'center', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                      >
                        {game.venue || game.stadium || ''}
                      </span>
                      <span className="game-details-link">Details →</span>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </div>
      )}
    </PageLayout>
  );
}

export default FootballEurope;
