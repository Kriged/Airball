import { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import PageLayout from '../../components/PageLayout';
import LoadingState from '../../components/LoadingState';
import { FootballLeagueBar, FootballCrest } from '../../components/football';
import { cachedResponseFetch, getCached, setCached, peekCachedFetch, STANDINGS_TTL_MS } from '../../utils/cache';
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

function getUefaZoneFallbackColor(zoneKeyOrLabel) {
  const lower = String(zoneKeyOrLabel || '').toLowerCase();
  if (lower.includes('round of 16') || lower.includes('r16') || lower.includes('automatic') || lower.includes('knockout direct')) {
    return '#408a71';
  }
  if (lower.includes('playoff') || lower.includes('play-off')) {
    return '#d9a441';
  }
  if (lower.includes('eliminated') || lower.includes('out')) {
    return '#d64545';
  }
  return null;
}

function resolveRowZoneColor(row, zones, pos) {
  if (row?.zoneColor) return row.zoneColor;
  if (Array.isArray(zones)) {
    const rowZoneKey = String(row?.zone || '').toLowerCase();
    for (const z of zones) {
      if (!z || typeof z !== 'object') continue;
      const zKey = String(z.key || z.id || z.zone || z.type || '').toLowerCase();
      const zLabel = String(z.label || z.name || '').toLowerCase();
      const matchByName = rowZoneKey && (rowZoneKey === zKey || rowZoneKey === zLabel);
      const from = z.from ?? z.minPos ?? z.start ?? null;
      const to = z.to ?? z.maxPos ?? z.end ?? null;
      const matchByRange =
        typeof from === 'number' && typeof to === 'number' && pos >= from && pos <= to;
      const matchByList =
        (Array.isArray(z.positions) && z.positions.includes(pos)) ||
        (Array.isArray(z.ranks) && z.ranks.includes(pos));

      if (matchByName || matchByRange || matchByList) {
        return z.color || getUefaZoneFallbackColor(zLabel || zKey);
      }
    }
  }
  return getUefaZoneFallbackColor(row?.zone);
}

function getFormPillStyle(result) {
  const r = String(result || '').toUpperCase();
  if (r === 'W') {
    return { background: 'rgba(64, 138, 113, 0.22)', color: '#b0e4cc', borderColor: '#285a48' };
  }
  if (r === 'L') {
    return { background: 'rgba(214, 69, 69, 0.16)', color: '#f2a3a3', borderColor: '#5c2626' };
  }
  return { background: '#171717', color: '#a3a3a3', borderColor: '#2a2a2a' };
}

function normalizeFormList(form) {
  if (Array.isArray(form)) return form.slice(-5);
  if (typeof form === 'string') {
    const cleaned = form.replace(/[^WDLwdl]/g, '').toUpperCase();
    return cleaned.split('').slice(-5);
  }
  return [];
}

function FootballEurope() {
  const [activeComp, setActiveComp] = useState('ucl');
  const [dataByComp, setDataByComp] = useState(() => {
    const initial = readInitialStandings('ucl');
    return initial ? { ucl: initial } : {};
  });
  const [errorByComp, setErrorByComp] = useState({});
  const [loadingComp, setLoadingComp] = useState(() => (readInitialStandings('ucl') ? null : 'ucl'));
  const [retryCount, setRetryCount] = useState(0);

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

  return (
    <PageLayout
      title="European Competitions"
      subtitle="UEFA Champions League, Europa League & Conference League standings"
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

      {loading ? (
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
                        <div style={{ display: 'inline-flex', gap: '4px', justifyContent: 'flex-end' }}>
                          {formList.length > 0 ? (
                            formList.map((res, idx) => (
                              <span
                                key={`${teamSlug || pos}-form-${idx}`}
                                style={{
                                  width: '20px',
                                  height: '20px',
                                  borderRadius: '4px',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  fontFamily: 'var(--font-mono)',
                                  fontSize: '0.68rem',
                                  fontWeight: 800,
                                  border: '1px solid transparent',
                                  ...getFormPillStyle(res),
                                }}
                                aria-label={res === 'W' ? 'Win' : res === 'D' ? 'Draw' : 'Loss'}
                              >
                                {String(res).toUpperCase()}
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
                const color = zone.color || getUefaZoneFallbackColor(label) || '#525252';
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
      )}
    </PageLayout>
  );
}

export default FootballEurope;
