import { useState, useEffect, useMemo, useRef } from 'react';
import { Link } from 'react-router-dom';
import PageLayout from '../../components/PageLayout';
import LoadingState from '../../components/LoadingState';
import { cachedResponseFetch, getCached, setCached, peekCachedFetch, getSportCacheKey } from '../../utils/cache';
import { useFighterPhoto } from '../../utils/useFighterPhoto';
import './UFC.css';

const CACHE_KEY = getSportCacheKey('ufc', 'rankings_v2');
const CACHE_TTL_MS = 300000;

const MEN_WEIGHT_CLASSES = [
  { key: 'Flyweight', label: 'Flyweight', weightLimit: '125 lbs' },
  { key: 'Bantamweight', label: 'Bantamweight', weightLimit: '135 lbs' },
  { key: 'Featherweight', label: 'Featherweight', weightLimit: '145 lbs' },
  { key: 'Lightweight', label: 'Lightweight', weightLimit: '155 lbs' },
  { key: 'Welterweight', label: 'Welterweight', weightLimit: '170 lbs' },
  { key: 'Middleweight', label: 'Middleweight', weightLimit: '185 lbs' },
  { key: 'Light Heavyweight', label: 'Light Heavyweight', weightLimit: '205 lbs' },
  { key: 'Heavyweight', label: 'Heavyweight', weightLimit: '265 lbs' },
];

const WOMEN_WEIGHT_CLASSES = [
  { key: "Women's Strawweight", label: 'Strawweight', weightLimit: '115 lbs' },
  { key: "Women's Flyweight", label: 'Flyweight', weightLimit: '125 lbs' },
  { key: "Women's Bantamweight", label: 'Bantamweight', weightLimit: '135 lbs' },
];

function parseTrend(trend) {
  if (trend == null || trend === '') {
    return { kind: 'flat', text: '—', title: 'No rank change' };
  }
  const raw = String(trend).trim();
  if (!raw || raw === '0' || raw === '-' || raw === '—') {
    return { kind: 'flat', text: '—', title: 'No rank change' };
  }
  const upper = raw.toUpperCase();
  if (upper === 'NR' || upper === 'NEW') {
    return { kind: 'nr', text: 'NR', title: 'Newly ranked' };
  }
  if (raw.startsWith('+') || raw.startsWith('▲') || (Number(raw) > 0 && !Number.isNaN(Number(raw)))) {
    const num = raw.replace(/[^\d]/g, '');
    return {
      kind: 'up',
      text: num ? `▲ ${num}` : '▲',
      title: num ? `Up ${num} (+${num})` : raw,
    };
  }
  if (raw.startsWith('-') || raw.startsWith('▼') || (Number(raw) < 0 && !Number.isNaN(Number(raw)))) {
    const num = raw.replace(/[^\d]/g, '');
    return {
      kind: 'down',
      text: num ? `▼ ${num}` : '▼',
      title: num ? `Down ${num} (-${num})` : raw,
    };
  }
  return { kind: 'flat', text: raw, title: raw };
}

function formatLastUpdated(raw) {
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(d);
}

function buildMetaLine(fighter) {
  if (!fighter) return [];
  const items = [];
  if (fighter.stance) items.push(fighter.stance);
  if (fighter.height) items.push(fighter.height);
  if (fighter.reach) items.push(`${fighter.reach} reach`);
  return items;
}

function TrendBadge({ trend }) {
  const parsed = parseTrend(trend);
  return (
    <span
      className={`ufc-rankings-trend is-${parsed.kind}`}
      title={parsed.title}
      aria-label={parsed.title}
    >
      {parsed.text}
    </span>
  );
}

function FighterAvatar({ name, photoUrl, size = 'lg' }) {
  const fallbackUrl = useFighterPhoto(photoUrl ? '' : name);
  const resolvedUrl = photoUrl || fallbackUrl;
  const [failedUrl, setFailedUrl] = useState('');
  const showImage = Boolean(resolvedUrl) && failedUrl !== resolvedUrl;

  return (
    <div className={`ufc-rankings-avatar is-${size}`}>
      {showImage ? (
        <img
          src={resolvedUrl}
          alt={name}
          className="ufc-rankings-avatar-img"
          onError={() => setFailedUrl(resolvedUrl)}
        />
      ) : (
        <svg
          className="ufc-rankings-avatar-fallback"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          aria-hidden="true"
        >
          <circle cx="12" cy="8" r="4" />
          <path d="M4 20c0-3.8 3.6-6.5 8-6.5s8 2.7 8 6.5" />
        </svg>
      )}
    </div>
  );
}

function FighterName({ fighter }) {
  if (fighter?.ufcUrl) {
    return (
      <a
        href={fighter.ufcUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="ufc-rankings-fighter-link"
      >
        {fighter.name}
      </a>
    );
  }
  return <span className="ufc-rankings-fighter-name">{fighter?.name}</span>;
}

function SpotlightCard({ fighter, badgeLabel, compareLabel, isP4P = false }) {
  if (!fighter) return null;
  const metaItems = buildMetaLine(fighter);

  return (
    <div className={`ufc-rankings-spotlight ${isP4P ? 'is-p4p' : 'is-champ'}`}>
      <div className="ufc-rankings-spotlight-top">
        <span className="ufc-rankings-spotlight-badge">{badgeLabel}</span>
        <TrendBadge trend={fighter.trend} />
      </div>

      <div className="ufc-rankings-spotlight-body">
        <FighterAvatar name={fighter.name} photoUrl={fighter.photoUrl} size="lg" />

        <div className="ufc-rankings-spotlight-info">
          <div className="ufc-rankings-spotlight-name-row">
            <h3 className="ufc-rankings-spotlight-name">
              <FighterName fighter={fighter} />
            </h3>
            {fighter.record && (
              <span className="ufc-rankings-spotlight-record">{fighter.record}</span>
            )}
          </div>

          {fighter.nickname && (
            <div className="ufc-rankings-spotlight-nick">&ldquo;{fighter.nickname}&rdquo;</div>
          )}

          {metaItems.length > 0 && (
            <div className="ufc-rankings-spotlight-meta">
              {metaItems.map((item) => (
                <span key={item} className="ufc-rankings-meta-chip">{item}</span>
              ))}
            </div>
          )}
        </div>

        {fighter.fighterId && (
          <Link
            to={`/ufc/compare?f1=${fighter.fighterId}`}
            className="ufc-rankings-compare-btn"
          >
            {compareLabel}
          </Link>
        )}
      </div>
    </div>
  );
}

function RankedFighterRow({ fighter, championId = null, showCompareVsChamp = false }) {
  const canCompareVsChamp = showCompareVsChamp && Boolean(championId) && Boolean(fighter.fighterId);

  return (
    <div className="ufc-rankings-row">
      <span className="ufc-rankings-rank">#{fighter.rank}</span>
      <TrendBadge trend={fighter.trend} />
      <div className="ufc-rankings-row-main">
        <FighterName fighter={fighter} />
        {fighter.nickname && (
          <span className="ufc-rankings-row-nick">&ldquo;{fighter.nickname}&rdquo;</span>
        )}
      </div>
      <div className="ufc-rankings-row-right">
        {fighter.record && <span className="ufc-rankings-row-record">{fighter.record}</span>}
        {canCompareVsChamp && (
          <Link
            to={`/ufc/compare?f1=${championId}&f2=${fighter.fighterId}`}
            className="ufc-rankings-row-compare"
            aria-label={`Compare ${fighter.name} vs champion`}
          >
            Compare vs Champ
          </Link>
        )}
      </div>
    </div>
  );
}

function UFCRankings() {
  const [rankings, setRankings] = useState(() => {
    const c = getCached(CACHE_KEY, CACHE_TTL_MS);
    if (c) return c.data;
    return peekCachedFetch('/api/ufc/rankings') || {};
  });
  const [loading, setLoading] = useState(
    () => !getCached(CACHE_KEY, CACHE_TTL_MS) && !peekCachedFetch('/api/ufc/rankings')
  );
  const [gender, setGender] = useState('men');
  const [selectedWeightByGender, setSelectedWeightByGender] = useState({
    men: 'Lightweight',
    women: "Women's Strawweight",
  });

  useEffect(() => {
    const c = getCached(CACHE_KEY, CACHE_TTL_MS);
    if (c && !c.isStale) return;
    let mounted = true;
    cachedResponseFetch('/api/ufc/rankings')
      .then((r) => (r.ok ? r.json() : {}))
      .then((d) => {
        if (!mounted) return;
        const payload = d && typeof d === 'object' ? d : {};
        setRankings(payload);
        setCached(CACHE_KEY, payload);
        setLoading(false);
      })
      .catch(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const meta = rankings?._meta || {};
  const hasData = useMemo(
    () =>
      Object.entries(rankings || {}).some(
        ([key, list]) => key !== '_meta' && Array.isArray(list) && list.length > 0
      ),
    [rankings]
  );

  const genderMeta = meta?.[gender] || {};
  const p4pKey =
    genderMeta.p4pKey ||
    (gender === 'women' ? "Women's Pound for Pound" : "Men's Pound for Pound");

  const weightClasses = useMemo(() => {
    if (Array.isArray(genderMeta.weightClasses) && genderMeta.weightClasses.length > 0) {
      return genderMeta.weightClasses;
    }
    return gender === 'women' ? WOMEN_WEIGHT_CLASSES : MEN_WEIGHT_CLASSES;
  }, [gender, genderMeta.weightClasses]);

  const activeWeightClass = useMemo(() => {
    const chosenKey = selectedWeightByGender[gender];
    return (
      weightClasses.find((wc) => wc.key === chosenKey) ||
      weightClasses.find((wc) => Array.isArray(rankings?.[wc.key]) && rankings[wc.key].length > 0) ||
      weightClasses[0]
    );
  }, [gender, rankings, selectedWeightByGender, weightClasses]);

  const p4pFighters = useMemo(() => {
    const list = Array.isArray(rankings?.[p4pKey]) ? rankings[p4pKey] : [];
    return [...list].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
  }, [rankings, p4pKey]);

  const p4pLeader = useMemo(
    () => p4pFighters.find((f) => f.rank === 1) || p4pFighters[0] || null,
    [p4pFighters]
  );
  const p4pContenders = useMemo(
    () => (p4pLeader ? p4pFighters.filter((f) => f !== p4pLeader) : []),
    [p4pFighters, p4pLeader]
  );

  const divisionFighters = useMemo(() => {
    const key = activeWeightClass?.key;
    const list = key && Array.isArray(rankings?.[key]) ? rankings[key] : [];
    return list;
  }, [rankings, activeWeightClass]);

  const divisionChampion = useMemo(
    () => divisionFighters.find((f) => f.isChampion || f.rank === 0) || null,
    [divisionFighters]
  );
  const divisionContenders = useMemo(
    () =>
      divisionFighters
        .filter((f) => !(f.isChampion || f.rank === 0))
        .sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99)),
    [divisionFighters]
  );

  const lastUpdatedText = formatLastUpdated(meta.lastUpdated);
  const sourceLabel = meta.source ? `Source: ${meta.source}` : 'Official UFC Rankings';
  const weightSwitcherRef = useRef(null);
  const weightBtnRefs = useRef(new Map());

  useEffect(() => {
    const container = weightSwitcherRef.current;
    const activeKey = activeWeightClass?.key;
    if (!container || !activeKey) return;
    if (container.scrollWidth <= container.clientWidth + 1) return;
    const btn = weightBtnRefs.current.get(activeKey);
    if (!btn || typeof container.scrollTo !== 'function') return;
    const targetLeft = btn.offsetLeft - (container.clientWidth / 2) + (btn.offsetWidth / 2);
    container.scrollTo({
      left: Math.max(0, targetLeft),
      behavior: 'smooth',
    });
  }, [activeWeightClass?.key, gender]);

  const handleSelectWeightClass = (key) => {
    setSelectedWeightByGender((prev) => ({ ...prev, [gender]: key }));
  };

  return (
    <PageLayout
      title="UFC Rankings"
      subtitle="Official Pound-for-Pound & Weight-Class Rankings"
      icon="📋"
      accentColor="#950101"
      bannerImage="/images/standings.png"
    >
      <div className="ufc-rankings-shell">
        {loading ? (
          <LoadingState variant="table" count={10} label="Loading UFC rankings..." />
        ) : hasData ? (
          <>
            {/* Top Controls Bar */}
            <div className="ufc-rankings-controls">
              <div className="ufc-center-range-group" role="group" aria-label="Division gender">
                <button
                  type="button"
                  className={`ufc-center-pill-btn ufc-rankings-gender-btn ${gender === 'men' ? 'is-active' : ''}`}
                  aria-pressed={gender === 'men'}
                  onClick={() => setGender('men')}
                >
                  Men&apos;s
                </button>
                <button
                  type="button"
                  className={`ufc-center-pill-btn ufc-rankings-gender-btn ${gender === 'women' ? 'is-active' : ''}`}
                  aria-pressed={gender === 'women'}
                  onClick={() => setGender('women')}
                >
                  Women&apos;s
                </button>
              </div>

              <div className="ufc-rankings-meta-pills">
                <span className="ufc-rankings-meta-pill">Official UFC Rankings</span>
                {meta.source && (
                  <span className="ufc-rankings-meta-pill">{sourceLabel}</span>
                )}
                {lastUpdatedText && (
                  <span className="ufc-rankings-meta-pill">Updated {lastUpdatedText}</span>
                )}
              </div>
            </div>

            {/* Two Halves Grid */}
            <div className="ufc-rankings-halves">
              {/* Left Half: Pound-for-Pound */}
              <section
                className="ufc-rankings-panel"
                aria-label={gender === 'women' ? "Women's Pound-for-Pound Rankings" : "Men's Pound-for-Pound Rankings"}
              >
                <div className="ufc-rankings-panel-header">
                  <div>
                    <h2 className="ufc-rankings-panel-title">
                      {gender === 'women' ? "Women's Pound-for-Pound" : "Men's Pound-for-Pound"}
                    </h2>
                    <p className="ufc-rankings-panel-sub">Top Ranked Fighters Across All Divisions</p>
                  </div>
                  <span className="ufc-rankings-count-pill">P4P</span>
                </div>

                {p4pLeader ? (
                  <>
                    <SpotlightCard
                      fighter={p4pLeader}
                      badgeLabel="#1 P4P"
                      compareLabel="Compare"
                      isP4P
                    />
                    {p4pContenders.length > 0 && (
                      <div className="ufc-rankings-list">
                        {p4pContenders.map((fighter) => (
                          <RankedFighterRow
                            key={`${fighter.rank}-${fighter.name}`}
                            fighter={fighter}
                          />
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="ufc-rankings-panel-empty">
                    No Pound-for-Pound rankings available.
                  </div>
                )}
              </section>

              {/* Right Half: Weight-Class Switcher + Division Rankings */}
              <section
                className="ufc-rankings-panel"
                aria-label="Weight Class Rankings"
              >
                <div ref={weightSwitcherRef} className="ufc-weight-switcher ufc-center-range-group" role="group" aria-label="Weight classes">
                  {weightClasses.map((wc) => {
                    const isActive = activeWeightClass?.key === wc.key;
                    return (
                      <button
                        key={wc.key}
                        ref={(node) => {
                          if (node) weightBtnRefs.current.set(wc.key, node);
                          else weightBtnRefs.current.delete(wc.key);
                        }}
                        type="button"
                        className={`ufc-center-pill-btn ufc-weight-pill-btn ${isActive ? 'is-active' : ''}`}
                        aria-pressed={isActive}
                        onClick={() => handleSelectWeightClass(wc.key)}
                      >
                        {wc.label}
                      </button>
                    );
                  })}
                </div>

                {activeWeightClass && (
                  <div className="ufc-rankings-panel-header">
                    <div>
                      <h2 className="ufc-rankings-panel-title">{activeWeightClass.key}</h2>
                      <p className="ufc-rankings-panel-sub">
                        {activeWeightClass.key}
                        {activeWeightClass.weightLimit ? ` • ${activeWeightClass.weightLimit}` : ''}
                      </p>
                    </div>
                    {activeWeightClass.weightLimit && (
                      <span className="ufc-rankings-count-pill">{activeWeightClass.weightLimit}</span>
                    )}
                  </div>
                )}

                {divisionChampion ? (
                  <SpotlightCard
                    fighter={divisionChampion}
                    badgeLabel={divisionChampion.isInterim ? 'INTERIM CHAMPION' : 'CHAMPION'}
                    compareLabel="Compare Champ"
                  />
                ) : (
                  <div className="ufc-rankings-vacant-banner">
                    Title Vacant — Top Contenders
                  </div>
                )}

                {divisionContenders.length > 0 ? (
                  <div className="ufc-rankings-list">
                    {divisionContenders.map((fighter) => (
                      <RankedFighterRow
                        key={`${fighter.rank}-${fighter.name}`}
                        fighter={fighter}
                        championId={divisionChampion?.fighterId || null}
                        showCompareVsChamp
                      />
                    ))}
                  </div>
                ) : (
                  !divisionChampion && (
                    <div className="ufc-rankings-panel-empty">
                      No ranked contenders available for this division.
                    </div>
                  )
                )}
              </section>
            </div>
          </>
        ) : (
          <div className="empty-state">
            <div className="empty-state-icon">📋</div>
            <p className="empty-state-text">
              UFC rankings data is currently unavailable. Rankings are updated after events.
            </p>
          </div>
        )}
      </div>
    </PageLayout>
  );
}

export default UFCRankings;
