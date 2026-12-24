import { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import PageLayout from '../../components/PageLayout';
import LoadingState from '../../components/LoadingState';
import { FootballLeagueBar, FootballCrest } from '../../components/football';
import { cachedResponseFetch, getCached, setCached, peekCachedFetch, STANDINGS_TTL_MS } from '../../utils/cache';
import './Football.css';

const DOMESTIC_LEAGUES = [
  { slug: 'epl', label: 'Premier League', shortName: 'EPL', abbr: 'EPL', color: '#408a71' },
  { slug: 'laliga', label: 'La Liga', shortName: 'La Liga', abbr: 'LAL', color: '#e06c4d' },
  { slug: 'seriea', label: 'Serie A', shortName: 'Serie A', abbr: 'SA', color: '#3b82f6' },
  { slug: 'bundesliga', label: 'Bundesliga', shortName: 'Bundesliga', abbr: 'BUN', color: '#d64545' },
  { slug: 'ligue1', label: 'Ligue 1', shortName: 'Ligue 1', abbr: 'L1', color: '#5fa8d3' },
];

const STANDINGS_CACHE_TTL_MS = STANDINGS_TTL_MS;

function getCacheKey(leagueSlug) {
  return `football:standings:${leagueSlug}`;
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

function readInitialStandings(leagueSlug) {
  const cached = getCached(getCacheKey(leagueSlug), STANDINGS_CACHE_TTL_MS);
  if (cached?.data) return cached.data;
  return normalizeStandingsPayload(peekCachedFetch(`/api/football/standings/${encodeURIComponent(leagueSlug)}`));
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

function getZoneFallbackColor(zoneKeyOrLabel) {
  const lower = String(zoneKeyOrLabel || '').toLowerCase();
  if (!lower) return null;
  if (lower.includes('relegation_playoff') || lower.includes('relegation play-off') || lower.includes('relegation playoff')) {
    return '#e07b39';
  }
  if (lower.includes('playoff_unseeded') || lower.includes('unseeded')) {
    return '#b8860b';
  }
  if (lower.includes('champions') || lower === 'ucl' || lower.includes('ucl')) return '#408a71';
  if (lower.includes('europa') || lower === 'uel' || lower.includes('uel')) return '#e07b39';
  if (lower.includes('conference') || lower === 'uecl' || lower.includes('uecl')) return '#3b82f6';
  if (lower.includes('relegation') || lower.includes('drop') || lower.includes('eliminated')) return '#d64545';
  if (lower.includes('playoff') || lower.includes('play-off')) return '#d9a441';
  return null;
}

function getLegendZoneColor(zone) {
  if (!zone || typeof zone !== 'object') return '#525252';
  return (
    sanitizeHexColor(zone.color) ||
    getZoneFallbackColor(zone.key || zone.id || zone.label || zone.name) ||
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
  return sanitizeHexColor(row?.zoneColor) || getZoneFallbackColor(row?.zoneLabel || row?.zone);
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

function FootballDomestic() {
  const [activeLeague, setActiveLeague] = useState('epl');
  const [dataByLeague, setDataByLeague] = useState(() => {
    const initial = readInitialStandings('epl');
    return initial ? { epl: initial } : {};
  });
  const [errorByLeague, setErrorByLeague] = useState({});
  const [loadingLeague, setLoadingLeague] = useState(() => (readInitialStandings('epl') ? null : 'epl'));
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    const cacheKey = getCacheKey(activeLeague);
    const cached = getCached(cacheKey, STANDINGS_CACHE_TTL_MS);
    if (retryCount === 0 && cached && !cached.isStale && cached.data) {
      return undefined;
    }

    let isMounted = true;
    const url = `/api/football/standings/${encodeURIComponent(activeLeague)}`;

    cachedResponseFetch(url, {
      force: retryCount > 0,
      ttlMs: STANDINGS_TTL_MS,
      swr: retryCount === 0,
      onRevalidate: (fresh) => {
        if (!isMounted) return;
        const norm = normalizeStandingsPayload(fresh);
        if (!norm) return;
        setDataByLeague((prev) => ({ ...prev, [activeLeague]: norm }));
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
          throw new Error(data?.error || 'Failed to load league standings');
        }
        setDataByLeague((prev) => ({ ...prev, [activeLeague]: normalized }));
        setErrorByLeague((prev) => ({ ...prev, [activeLeague]: null }));
        setCached(cacheKey, normalized);
        setLoadingLeague((cur) => (cur === activeLeague ? null : cur));
      })
      .catch((err) => {
        if (!isMounted) return;
        console.error('Failed to fetch domestic football standings:', err);
        if (!cached?.data) {
          setErrorByLeague((prev) => ({
            ...prev,
            [activeLeague]: err.message || 'Unable to load league standings right now.',
          }));
        }
        setLoadingLeague((cur) => (cur === activeLeague ? null : cur));
      });

    return () => {
      isMounted = false;
    };
  }, [activeLeague, retryCount]);

  const currentData = dataByLeague[activeLeague] ?? readInitialStandings(activeLeague) ?? null;
  const error = errorByLeague[activeLeague] || null;
  const loading = loadingLeague === activeLeague || (!currentData && !error);

  const standings = useMemo(
    () => (Array.isArray(currentData?.standings) ? currentData.standings : []),
    [currentData]
  );
  const zones = useMemo(
    () => (Array.isArray(currentData?.zones) ? currentData.zones : []),
    [currentData]
  );

  const activeLeagueMeta =
    DOMESTIC_LEAGUES.find((l) => l.slug === activeLeague) || DOMESTIC_LEAGUES[0];

  const handleSelectLeague = (slug) => {
    if (slug === activeLeague) return;
    const cached = getCached(getCacheKey(slug), STANDINGS_CACHE_TTL_MS);
    const hasFreshCache = Boolean(cached && !cached.isStale && cached.data);
    setActiveLeague(slug);
    setErrorByLeague((prev) => ({ ...prev, [slug]: null }));
    setLoadingLeague(hasFreshCache ? null : slug);
  };

  const handleRetry = () => {
    setErrorByLeague((prev) => ({ ...prev, [activeLeague]: null }));
    setLoadingLeague(activeLeague);
    setRetryCount((c) => c + 1);
  };

  return (
    <PageLayout
      title="Domestic Leagues"
      subtitle="Top 5 Tier-1 European league tables & standings"
      icon="🏆"
      accentColor="#408a71"
    >
      <FootballLeagueBar
        leagues={DOMESTIC_LEAGUES}
        activeLeague={activeLeague}
        onSelect={handleSelectLeague}
        idPrefix="football-domestic-league"
        ariaLabel="Select domestic European league"
      />

      {loading ? (
        <div style={{ marginTop: '20px' }}>
          <LoadingState
            variant="table"
            count={10}
            tone="football"
            label={`Loading ${activeLeagueMeta.label} table...`}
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
            id="football-domestic-retry-btn"
          >
            Retry
          </button>
        </div>
      ) : standings.length === 0 ? (
        <div className="empty-state">
          <div className="empty-state-icon">📋</div>
          <p className="empty-state-text">No standings available for {activeLeagueMeta.label}.</p>
        </div>
      ) : (
        <>
          <div className="data-table-wrapper" id="football-domestic-table" style={{ marginTop: '20px' }}>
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
                            state={{ from: 'domestic', league: activeLeague }}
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
            <div className="standings-legend" style={{ flexWrap: 'wrap' }} id="football-domestic-legend">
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
      )}
    </PageLayout>
  );
}

export default FootballDomestic;
