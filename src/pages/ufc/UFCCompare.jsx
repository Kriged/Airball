import { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import PageLayout from '../../components/PageLayout';
import LoadingState, { LoadingSpinner } from '../../components/LoadingState';
import { useFighterPhoto } from '../../utils/useFighterPhoto';
import { cachedResponseFetch, peekCachedFetch } from '../../utils/cache';
import './UFC.css';

const DEFAULT_FIGHTER_1 = 'conor-mcgregor';
const DEFAULT_FIGHTER_2 = 'dustin-poirier';

const FEATURED_MATCHUPS = [
  { f1: 'conor-mcgregor', f2: 'dustin-poirier', label: 'McGregor vs. Poirier' },
  { f1: 'jon-jones', f2: 'stipe-miocic', label: 'Jones vs. Miocic' },
  { f1: 'islam-makhachev', f2: 'charles-oliveira', label: 'Makhachev vs. Oliveira' },
  { f1: 'alex-pereira', f2: 'israel-adesanya', label: 'Pereira vs. Adesanya' },
  { f1: 'sean-omalley', f2: 'merab-dvalishvili', label: "O'Malley vs. Dvalishvili" },
];

function FighterAvatar({ name }) {
  const photoUrl = useFighterPhoto(name);
  return photoUrl ? (
    <img
      src={photoUrl}
      alt={name}
      className="ufc-compare-avatar"
      style={{ width: 80, height: 80, borderRadius: '50%', objectFit: 'cover', border: '1px solid var(--theme-border)', background: 'var(--theme-hover)' }}
      onError={(e) => { e.currentTarget.style.display = 'none'; }}
    />
  ) : (
    <div className="ufc-compare-avatar-fallback" style={{ width: 80, height: 80, borderRadius: '50%', background: 'var(--theme-hover)', border: '1px solid var(--theme-border)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '2rem' }}>
      🥊
    </div>
  );
}

const FIGHTERS_URL = '/api/ufc/fighters?limit=100&sort_by=wins';

function UFCCompare() {
  const [searchParams, setSearchParams] = useSearchParams();
  const fighter1Id = searchParams.get('f1') || searchParams.get('fighter1') || DEFAULT_FIGHTER_1;
  const fighter2Id = searchParams.get('f2') || searchParams.get('fighter2') || DEFAULT_FIGHTER_2;

  const currentPair = `${fighter1Id}::${fighter2Id}`;
  const compareUrl = `/api/ufc/fighters/compare?fighter1=${encodeURIComponent(fighter1Id)}&fighter2=${encodeURIComponent(fighter2Id)}`;

  const [comparison, setComparison] = useState(() => peekCachedFetch(compareUrl));
  const [loadedPair, setLoadedPair] = useState(() => (peekCachedFetch(compareUrl) ? currentPair : null));
  const [allFighters, setAllFighters] = useState(() => {
    const cached = peekCachedFetch(FIGHTERS_URL);
    return Array.isArray(cached) ? cached : (cached?.data || []);
  });
  const [fightersLoading, setFightersLoading] = useState(() => {
    const cached = peekCachedFetch(FIGHTERS_URL);
    const list = Array.isArray(cached) ? cached : (cached?.data || []);
    return list.length === 0;
  });

  const cachedComparison = loadedPair === currentPair ? comparison : peekCachedFetch(compareUrl);
  const loading = loadedPair !== currentPair && !cachedComparison;
  const activeComparison = cachedComparison;

  // Load fighter dropdown options
  useEffect(() => {
    let cancelled = false;
    cachedResponseFetch(FIGHTERS_URL)
      .then(r => r.ok ? r.json() : [])
      .then(d => {
        if (cancelled) return;
        const list = Array.isArray(d) ? d : (d.data || []);
        setAllFighters(list);
        setFightersLoading(false);
      })
      .catch(() => {
        if (!cancelled) setFightersLoading(false);
      });
    return () => { cancelled = true; };
  }, []);

  // Fetch head-to-head comparison
  useEffect(() => {
    if (!fighter1Id || !fighter2Id) return;
    let cancelled = false;
    const pairKey = `${fighter1Id}::${fighter2Id}`;

    cachedResponseFetch(compareUrl)
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        if (cancelled) return;
        if (data && !data.error) {
          setComparison(data);
        } else {
          setComparison(null);
        }
        setLoadedPair(pairKey);
      })
      .catch(() => {
        if (!cancelled) {
          setComparison(null);
          setLoadedPair(pairKey);
        }
      });

    return () => { cancelled = true; };
  }, [fighter1Id, fighter2Id, compareUrl]);

  const handleSelectMatchup = (f1, f2) => {
    setSearchParams({ f1, f2 });
  };

  const handleSwapFighters = () => {
    setSearchParams({ f1: fighter2Id, f2: fighter1Id });
  };

  const handleRandomMatchup = () => {
    if (allFighters.length < 2) {
      const pick = FEATURED_MATCHUPS[Math.floor(Math.random() * FEATURED_MATCHUPS.length)];
      setSearchParams({ f1: pick.f1, f2: pick.f2 });
      return;
    }
    const i1 = Math.floor(Math.random() * allFighters.length);
    let i2 = Math.floor(Math.random() * allFighters.length);
    if (i2 === i1) i2 = (i1 + 1) % allFighters.length;
    setSearchParams({ f1: allFighters[i1].id, f2: allFighters[i2].id });
  };

  const statMetrics = [
    { key: 'slpm', label: 'Strikes Landed/Min', isHigherBetter: true, format: (v) => Number(v).toFixed(2) },
    { key: 'str_acc', label: 'Strike Accuracy', isHigherBetter: true, format: (v) => `${Math.round(v * 100)}%` },
    { key: 'sapm', label: 'Strikes Absorbed/Min', isHigherBetter: false, format: (v) => Number(v).toFixed(2) },
    { key: 'str_def', label: 'Strike Defense', isHigherBetter: true, format: (v) => `${Math.round(v * 100)}%` },
    { key: 'td_avg', label: 'Takedowns / 15m', isHigherBetter: true, format: (v) => Number(v).toFixed(2) },
    { key: 'td_acc', label: 'Takedown Accuracy', isHigherBetter: true, format: (v) => `${Math.round(v * 100)}%` },
    { key: 'td_def', label: 'Takedown Defense', isHigherBetter: true, format: (v) => `${Math.round(v * 100)}%` },
    { key: 'sub_avg', label: 'Submission Avg', isHigherBetter: true, format: (v) => Number(v).toFixed(2) },
  ];

  const f1 = activeComparison?.fighter1;
  const f2 = activeComparison?.fighter2;
  const stats = activeComparison?.stats_comparison || {};
  const advantages = activeComparison?.advantages || { fighter1: [], fighter2: [] };

  return (
    <PageLayout
      title="UFC Fighter Comparison"
      subtitle="Head-to-head Tale of the Tape and advantage analysis"
      icon="⚔️"
      accentColor="#950101"
      bannerImage="/images/standings.png"
    >
      {/* Featured Matchups Quick Bar */}
      <div className="ufc-compare-featured-wrap" style={{ marginBottom: '20px' }}>
        <span className="ufc-compare-featured-label" style={{ fontSize: '0.78rem', color: 'var(--court-text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginRight: '10px' }}>
          Featured Matchups:
        </span>
        <div className="ufc-compare-featured" style={{ display: 'inline-flex', gap: '8px', flexWrap: 'wrap', marginTop: '6px', alignItems: 'center' }}>
          {FEATURED_MATCHUPS.map(m => (
            <button
              key={m.label}
              className={`filter-tab ${fighter1Id === m.f1 && fighter2Id === m.f2 ? 'active' : ''}`}
              onClick={() => handleSelectMatchup(m.f1, m.f2)}
              style={{ fontSize: '0.78rem', padding: '4px 10px' }}
            >
              {m.label}
            </button>
          ))}
          <button
            type="button"
            className="ufc-center-next-pill"
            onClick={handleRandomMatchup}
            title="Pick a random head-to-head matchup"
          >
            Random Matchup
          </button>
        </div>
      </div>

      {/* Fighter Selectors */}
      <div className="ufc-filter-row ufc-compare-selectors" style={{ alignItems: 'center', gap: '16px', background: 'var(--theme-card)', padding: '16px', borderRadius: 'var(--radius-md)', border: '1px solid var(--theme-border)', marginBottom: '24px' }}>
        <div className="ufc-compare-selector-field" style={{ flex: 1 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.72rem', color: 'var(--court-text-muted)', marginBottom: '4px', textTransform: 'uppercase' }}>
            <span>Fighter 1</span>
            {fightersLoading && allFighters.length === 0 && (
              <LoadingSpinner size={14} label="Loading fighters..." />
            )}
          </label>
          <select
            className="ufc-select"
            style={{ width: '100%' }}
            value={fighter1Id}
            onChange={(e) => {
              setSearchParams({ f1: e.target.value, f2: fighter2Id });
            }}
            id="fighter1-select"
          >
            {f1 && !allFighters.some(f => f.id === f1.id) && (
              <option key={f1.id} value={f1.id}>{f1.name} ({f1.record || 'UFC'})</option>
            )}
            {allFighters.map(f => (
              <option key={f.id} value={f.id}>{f.name} ({f.record || 'UFC'})</option>
            ))}
          </select>
        </div>

        <button
          type="button"
          className="ufc-compare-swap-btn"
          onClick={handleSwapFighters}
          title="Swap fighters"
          aria-label="Swap Fighter 1 and Fighter 2"
        >
          ⇄
        </button>

        <div className="ufc-compare-selector-field" style={{ flex: 1 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.72rem', color: 'var(--court-text-muted)', marginBottom: '4px', textTransform: 'uppercase' }}>
            <span>Fighter 2</span>
            {fightersLoading && allFighters.length === 0 && (
              <LoadingSpinner size={14} />
            )}
          </label>
          <select
            className="ufc-select"
            style={{ width: '100%' }}
            value={fighter2Id}
            onChange={(e) => {
              setSearchParams({ f1: fighter1Id, f2: e.target.value });
            }}
            id="fighter2-select"
          >
            {f2 && !allFighters.some(f => f.id === f2.id) && (
              <option key={f2.id} value={f2.id}>{f2.name} ({f2.record || 'UFC'})</option>
            )}
            {allFighters.map(f => (
              <option key={f.id} value={f.id}>{f.name} ({f.record || 'UFC'})</option>
            ))}
          </select>
        </div>
      </div>

      {loading ? (
        <LoadingState variant="compare" count={6} label="Comparing fighters..." />
      ) : activeComparison && f1 && f2 ? (
        <div className="ufc-compare-container">
          {/* Side-by-Side Cards */}
          <div className="ufc-compare-header">
            <div className="ufc-compare-fighter-card">
              <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '12px' }}>
                <FighterAvatar name={f1.name} />
              </div>
              <div style={{ fontSize: '1.2rem', fontWeight: 900, color: '#ffffff' }}>
                {f1.name}
              </div>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.82rem', color: 'var(--court-text-muted)', marginTop: '4px' }}>
                {f1.record}
              </div>
              <div style={{ fontSize: '0.75rem', color: '#a3a3a3', marginTop: '2px' }}>
                {f1.division}
              </div>
            </div>

            <div className="ufc-compare-vs-badge">
              VS
            </div>

            <div className="ufc-compare-fighter-card">
              <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '12px' }}>
                <FighterAvatar name={f2.name} />
              </div>
              <div style={{ fontSize: '1.2rem', fontWeight: 900, color: '#ffffff' }}>
                {f2.name}
              </div>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.82rem', color: 'var(--court-text-muted)', marginTop: '4px' }}>
                {f2.record}
              </div>
              <div style={{ fontSize: '0.75rem', color: '#a3a3a3', marginTop: '2px' }}>
                {f2.division}
              </div>
            </div>
          </div>

          {/* Advantages Overview Box */}
          <div className="ufc-advantages-box">
            <h3 style={{ fontSize: '0.85rem', fontWeight: 800, textTransform: 'uppercase', color: '#e5e5e5', letterSpacing: '0.05em' }}>
              Stat Advantage Breakdown
            </h3>
            <div className="ufc-advantages-grid">
              <div>
                <span style={{ fontSize: '0.82rem', fontWeight: 700, color: '#ffffff' }}>{f1.name} Edge:</span>
                <div className="ufc-advantage-list">
                  {advantages.fighter1 && advantages.fighter1.length > 0 ? (
                    advantages.fighter1.map(adv => (
                      <span key={adv} className="ufc-advantage-tag">✓ {adv}</span>
                    ))
                  ) : (
                    <span style={{ fontSize: '0.75rem', color: 'var(--court-text-muted)' }}>None recorded</span>
                  )}
                </div>
              </div>

              <div>
                <span style={{ fontSize: '0.82rem', fontWeight: 700, color: '#ffffff' }}>{f2.name} Edge:</span>
                <div className="ufc-advantage-list">
                  {advantages.fighter2 && advantages.fighter2.length > 0 ? (
                    advantages.fighter2.map(adv => (
                      <span key={adv} className="ufc-advantage-tag">✓ {adv}</span>
                    ))
                  ) : (
                    <span style={{ fontSize: '0.75rem', color: 'var(--court-text-muted)' }}>None recorded</span>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Head-to-Head Comparative Metric Bars */}
          <div className="ufc-leaderboard-card">
            <div className="ufc-leaderboard-title ufc-compare-stats-title">
              <span>{f1.name}</span>
              <span style={{ color: 'var(--court-text-muted)', fontSize: '0.8rem' }}>STATISTICAL COMPARISON</span>
              <span>{f2.name}</span>
            </div>

            {statMetrics.map(m => {
              const v1 = stats[m.key]?.fighter1 ?? 0;
              const v2 = stats[m.key]?.fighter2 ?? 0;
              const maxVal = Math.max(v1, v2, 0.001);

              const f1IsBetter = m.isHigherBetter ? v1 > v2 : (v1 < v2 && v1 > 0);
              const f2IsBetter = m.isHigherBetter ? v2 > v1 : (v2 < v1 && v2 > 0);

              const f1Width = Math.min(Math.round((v1 / (maxVal * 1.2)) * 100), 100);
              const f2Width = Math.min(Math.round((v2 / (maxVal * 1.2)) * 100), 100);

              return (
                <div className="ufc-stat-comparison-row" key={m.key}>
                  <div style={{ textAlign: 'right', fontFamily: 'var(--font-mono)', fontWeight: f1IsBetter ? 900 : 500, color: f1IsBetter ? 'var(--theme-win)' : 'var(--theme-text-secondary)' }}>
                    {m.format(v1)}
                  </div>

                  <div className="ufc-bar-wrapper">
                    <div
                      className="ufc-bar-fill-left"
                      style={{ width: `${f1Width}%`, background: f1IsBetter ? 'var(--theme-accent)' : 'var(--theme-subtle)' }}
                    />
                  </div>

                  <div style={{ textAlign: 'center', fontSize: '0.75rem', fontWeight: 700, color: 'var(--theme-text)' }}>
                    {m.label}
                  </div>

                  <div className="ufc-bar-wrapper">
                    <div
                      className="ufc-bar-fill-right"
                      style={{ width: `${f2Width}%`, background: f2IsBetter ? 'var(--theme-accent-soft)' : 'var(--theme-subtle)' }}
                    />
                  </div>

                  <div style={{ textAlign: 'left', fontFamily: 'var(--font-mono)', fontWeight: f2IsBetter ? 900 : 500, color: f2IsBetter ? 'var(--theme-win)' : 'var(--theme-text-secondary)' }}>
                    {m.format(v2)}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Tale of the Tape Physical Comparison */}
          <div className="ufc-leaderboard-card" style={{ marginTop: '16px' }}>
            <div className="ufc-leaderboard-title">
              <span>Physical Attributes</span>
            </div>
            <div className="ufc-compare-physical-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '14px', textAlign: 'center' }}>
              <div className="ufc-stat-box">
                <div className="ufc-stat-box-lbl">Height</div>
                <div style={{ fontSize: '0.95rem', fontWeight: 800, color: '#ffffff', marginTop: '4px' }}>
                  {f1.height || '--'} vs. {f2.height || '--'}
                </div>
              </div>
              <div className="ufc-stat-box">
                <div className="ufc-stat-box-lbl">Weight</div>
                <div style={{ fontSize: '0.95rem', fontWeight: 800, color: '#ffffff', marginTop: '4px' }}>
                  {f1.weight || '--'} vs. {f2.weight || '--'}
                </div>
              </div>
              <div className="ufc-stat-box">
                <div className="ufc-stat-box-lbl">Reach</div>
                <div style={{ fontSize: '0.95rem', fontWeight: 800, color: '#ffffff', marginTop: '4px' }}>
                  {f1.reach || '--'} vs. {f2.reach || '--'}
                </div>
              </div>
              <div className="ufc-stat-box">
                <div className="ufc-stat-box-lbl">Stance</div>
                <div style={{ fontSize: '0.95rem', fontWeight: 800, color: '#ffffff', marginTop: '4px' }}>
                  {f1.stance || 'Orthodox'} vs. {f2.stance || 'Orthodox'}
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="empty-state">
          <div className="empty-state-icon">⚠️</div>
          <p className="empty-state-text">Could not load head-to-head comparison.</p>
        </div>
      )}
    </PageLayout>
  );
}

export default UFCCompare;
