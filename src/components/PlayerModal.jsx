import { useState, useEffect, useMemo } from 'react';
import { RatingBadge, formatImpact, formatMinute } from '../features/ratings';
import {
  cachedFetch,
  peekCachedFetch,
  isFinalStatus,
  LIVE_TTL_MS,
  UPCOMING_TTL_MS,
  FINAL_TTL_MS,
} from '../utils/cache';
import './PlayerModal.css';

function buildFootballPlayerStatsUrl(gameId, playerId, teamId) {
  if (!gameId || !playerId) return null;
  const g = String(gameId).trim();
  const p = String(playerId).trim();
  if (!g.toLowerCase().startsWith('espn-')) return null;
  if (!p.toLowerCase().startsWith('espn-p-') && !/^\d+$/.test(p)) return null;
  const base = `/api/football/games/${encodeURIComponent(g)}/players/${encodeURIComponent(p)}/stats`;
  const tid = String(teamId || '').trim();
  return /^\d+$/.test(tid) ? `${base}?team_id=${encodeURIComponent(tid)}` : base;
}

function isLiveFootballStatus(status) {
  const s = String(status || '').toUpperCase();
  return s === 'LIVE' || s === 'HT' || s === 'HALFTIME' || s === 'IN_PROGRESS' || s === 'IN PROGRESS';
}

function isUpcomingFootballStatus(status) {
  const s = String(status || '').toUpperCase();
  return s === 'UPCOMING' || s === 'SCHEDULED' || s === 'PRE' || s === 'TIMED';
}

function PlayerModal({
  player,
  teamName,
  sport = 'nba',
  gameId = null,
  matchStatus = null,
  onClose,
}) {
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = '';
    };
  }, [onClose]);

  const isFootball = sport === 'football';
  const playerId = player?.id ?? player?.player_id ?? player?.playerId ?? null;
  const teamId = player?.team_id ?? player?.teamId ?? null;
  const isUpcomingMatch = isFootball && isUpcomingFootballStatus(matchStatus);
  const isFinalMatch = isFootball && isFinalStatus(matchStatus);
  const isLiveMatch = isFootball && isLiveFootballStatus(matchStatus);

  const statsUrl = useMemo(() => {
    if (!isFootball || !player || isUpcomingMatch) return null;
    return buildFootballPlayerStatsUrl(gameId, playerId, teamId);
  }, [isFootball, player, isUpcomingMatch, gameId, playerId, teamId]);

  const [statsFilter, setStatsFilter] = useState('active');
  const [statsSearch, setStatsSearch] = useState('');
  const [remoteStatsState, setRemoteStatsState] = useState(() => {
    const seeded = statsUrl ? peekCachedFetch(statsUrl) : null;
    return {
      url: statsUrl,
      data: seeded && Array.isArray(seeded.categories) ? seeded : null,
      error: null,
      loading: Boolean(statsUrl && !(seeded && Array.isArray(seeded.categories))),
    };
  });

  useEffect(() => {
    if (!statsUrl) return undefined;
    const controller = new AbortController();
    let cancelled = false;
    const seeded = peekCachedFetch(statsUrl);
    const hasSeeded = Boolean(seeded && Array.isArray(seeded.categories));
    const ttlMs = isFinalMatch ? FINAL_TTL_MS : (isLiveMatch ? LIVE_TTL_MS : UPCOMING_TTL_MS);

    cachedFetch(statsUrl, {
      force: isLiveMatch,
      ttlMs,
      swr: !isLiveMatch,
      signal: controller.signal,
      onRevalidate: (fresh) => {
        if (cancelled || !fresh || !Array.isArray(fresh.categories)) return;
        setRemoteStatsState({
          url: statsUrl,
          data: fresh,
          error: null,
          loading: false,
        });
      },
    })
      .then((data) => {
        if (cancelled) return;
        if (data && Array.isArray(data.categories)) {
          setRemoteStatsState({
            url: statsUrl,
            data,
            error: null,
            loading: false,
          });
        } else {
          setRemoteStatsState({
            url: statsUrl,
            data: null,
            error: 'Full match stats are not available for this player.',
            loading: false,
          });
        }
      })
      .catch((err) => {
        if (cancelled || err?.name === 'AbortError') return;
        setRemoteStatsState({
          url: statsUrl,
          data: hasSeeded ? seeded : null,
          error: err?.status === 404
            ? 'Full match stats are not available for this player.'
            : 'Unable to load full match stats right now.',
          loading: false,
        });
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [statsUrl, isFinalMatch, isLiveMatch]);

  const activeRemote = statsUrl && remoteStatsState.url === statsUrl ? remoteStatsState : null;
  const seededFallback = statsUrl && !activeRemote ? peekCachedFetch(statsUrl) : null;
  const fullStatsData = activeRemote?.data ?? (seededFallback && Array.isArray(seededFallback.categories) ? seededFallback : null);
  const fullStatsLoading = Boolean(statsUrl && !fullStatsData && (activeRemote ? activeRemote.loading : true));
  const fullStatsError = activeRemote?.error ?? null;
  const remoteSummary = fullStatsData?.summary || null;

  const isGK = String(player?.pos || player?.position || '').toUpperCase() === 'GK';

  const filteredCategories = useMemo(() => {
    const rawCats = Array.isArray(fullStatsData?.categories) ? fullStatsData.categories : [];
    if (rawCats.length === 0) return [];
    const orderMap = isGK
      ? { goalkeeping: 0, general: 1, defensive: 2, offensive: 3 }
      : { offensive: 0, defensive: 1, general: 2, goalkeeping: 3 };
    const q = statsSearch.trim().toLowerCase();

    return [...rawCats]
      .sort((a, b) => (orderMap[a.key] ?? 99) - (orderMap[b.key] ?? 99))
      .map((cat) => {
        const rows = (Array.isArray(cat.stats) ? cat.stats : []).filter((st) => {
          if (statsFilter === 'active' && !st.isNonZero && !q) return false;
          if (!q) return true;
          return (
            String(st.label || '').toLowerCase().includes(q)
            || String(st.name || '').toLowerCase().includes(q)
            || String(st.shortLabel || '').toLowerCase().includes(q)
            || String(cat.label || '').toLowerCase().includes(q)
          );
        });
        return { ...cat, stats: rows };
      })
      .filter((cat) => cat.stats.length > 0);
  }, [fullStatsData, isGK, statsFilter, statsSearch]);

  if (!player) return null;

  const isNFL = !isFootball && (sport === 'nfl' || player.passingYards !== undefined || player.touchdowns !== undefined);

  const initials = player.name
    ? player.name
        .split(' ')
        .map((n) => n[0])
        .join('')
        .slice(0, 2)
    : '—';

  const hasRating = typeof player.rating === 'number';
  const rating = hasRating ? player.rating : null;
  const footballRating = typeof player.rating === 'number'
    ? player.rating
    : (typeof player.cirRating === 'number' ? player.cirRating : null);

  const isOnPitch = Boolean(player.is_on_pitch ?? player.isOnPitch);
  const footballGoals = remoteSummary?.goals ?? player.goals;
  const footballAssists = remoteSummary?.assists ?? player.assists;
  const rawXg = remoteSummary?.xG ?? player.xG ?? player.xg;
  const formattedXg = typeof rawXg === 'number' ? rawXg.toFixed(2) : (rawXg ?? '—');
  const footballKeyPasses = remoteSummary?.keyPasses ?? player.keyPasses ?? player.key_passes ?? '—';
  const footballShots = remoteSummary?.shots ?? player.shots ?? '—';
  const footballShotsOnTarget = remoteSummary?.shotsOnTarget ?? player.shotsOnTarget;
  const footballFoulsCommitted = remoteSummary?.foulsCommitted ?? player.foulsCommitted;
  const footballFoulsSuffered = remoteSummary?.foulsSuffered ?? player.foulsSuffered;
  const footballSaves = remoteSummary?.saves ?? player.saves;
  const hasSaves = footballSaves !== undefined && footballSaves !== null;
  const showSaves = isGK && hasSaves;
  const footballMinutesRaw = remoteSummary?.minutes ?? player.min ?? player.minutes ?? player.minutes_played ?? player.minutesPlayed;
  const footballMinutes = footballMinutesRaw !== undefined && footballMinutesRaw !== null && footballMinutesRaw !== ''
    ? (typeof footballMinutesRaw === 'number' ? `${footballMinutesRaw}'` : String(footballMinutesRaw))
    : '—';
  const footballYellowCards = remoteSummary?.yellowCards ?? player.yellowCards ?? 0;
  const footballRedCards = remoteSummary?.redCards ?? player.redCards ?? 0;
  const hasPlayed = fullStatsData ? Boolean(fullStatsData.played) : true;

  const hasPM = typeof player.pm === 'number';
  const plusMinus = hasPM ? player.pm : null;

  const hasFG = player.fga > 0;
  const fgPct = hasFG ? ((player.fgm / player.fga) * 100).toFixed(1) : null;

  const pie = typeof player.pie === 'number' ? player.pie.toFixed(1) : null;
  const positiveEvents = Array.isArray(player.breakdown?.positive) ? player.breakdown.positive : [];
  const negativeEvents = Array.isArray(player.breakdown?.negative) ? player.breakdown.negative : [];
  const hasBreakdown = !isNFL && (positiveEvents.length > 0 || negativeEvents.length > 0);

  const hasFootballMatchStatsSection = isFootball && Boolean(gameId);

  return (
    <div className="player-modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-labelledby="player-modal-title">
      <div
        className={`glass-panel player-modal-content ${isFootball ? 'player-modal-content--football' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Fixed Header */}
        <div className="player-modal-header">
          <div className="player-header-identity">
            {player.image ? (
              <img
                src={player.image}
                alt={player.name}
                className="player-avatar"
                style={{ objectFit: 'cover' }}
                onError={(e) => { e.target.style.display = 'none'; }}
              />
            ) : (
              <div className="player-avatar">{initials}</div>
            )}
            <div className="player-title-block">
              <h3 id="player-modal-title">{player.name}</h3>
              <div className="player-title-meta">
                {teamName || player.team || (isFootball ? 'Football' : isNFL ? 'NFL' : 'Player')} • #{player.num || player.number || player.jersey_number || '—'} • {player.detailedPos || player.pos || player.position || '—'}
              </div>
            </div>
          </div>
          <button className="player-close-btn" onClick={onClose} aria-label="Close modal">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* Scrollable Content Body */}
        <div className="player-modal-body">
          {/* Top 3 Impact Metrics */}
          {isFootball ? (
            <div className="player-metrics-grid">
              <div className="player-metric-card">
                <span className="player-metric-label">CIR Rating</span>
                {footballRating !== null ? (
                  <div style={{ display: 'flex', justifyContent: 'center' }}>
                    <RatingBadge
                      ratingData={player}
                      rating={footballRating}
                      playerName={player.name}
                      sport="football"
                      size="lg"
                      interactive={false}
                    />
                  </div>
                ) : (
                  <span className="player-metric-value" style={{ color: 'var(--court-text-muted)' }}>—</span>
                )}
              </div>

              <div className="player-metric-card">
                <span className="player-metric-label">Goals</span>
                <span
                  className="player-metric-value"
                  style={{ color: (footballGoals ?? 0) > 0 ? '#b0e4cc' : 'var(--court-text-muted)' }}
                >
                  {footballGoals ?? '—'}
                </span>
              </div>

              <div className="player-metric-card">
                <span className="player-metric-label">Assists</span>
                <span
                  className="player-metric-value"
                  style={{ color: (footballAssists ?? 0) > 0 ? '#b0e4cc' : 'var(--court-text-muted)' }}
                >
                  {footballAssists ?? '—'}
                </span>
              </div>
            </div>
          ) : isNFL ? (
            <div className="player-metrics-grid">
              <div className="player-metric-card">
                <span className="player-metric-label">Pass Yards</span>
                <span className="player-metric-value" style={{ color: player.passingYards ? '#00E676' : 'var(--court-text-muted)' }}>
                  {(player.passingYards || 0).toLocaleString()}
                </span>
              </div>
              <div className="player-metric-card">
                <span className="player-metric-label">Rush Yards</span>
                <span className="player-metric-value" style={{ color: player.rushingYards ? '#FFB800' : 'var(--court-text-muted)' }}>
                  {(player.rushingYards || 0).toLocaleString()}
                </span>
              </div>
              <div className="player-metric-card">
                <span className="player-metric-label">Rec Yards</span>
                <span className="player-metric-value" style={{ color: player.receivingYards ? '#00E5FF' : 'var(--court-text-muted)' }}>
                  {(player.receivingYards || 0).toLocaleString()}
                </span>
              </div>
            </div>
          ) : (
            <div className="player-metrics-grid">
              <div className="player-metric-card">
                <span className="player-metric-label">Impact Rating</span>
                {rating !== null ? (
                  <div style={{ display: 'flex', justifyContent: 'center' }}>
                    <RatingBadge
                      ratingData={player}
                      playerName={player.name}
                      sport="basketball"
                      size="lg"
                      interactive={false}
                    />
                  </div>
                ) : (
                  <span className="player-metric-value" style={{ color: 'var(--court-text-muted)' }}>—</span>
                )}
              </div>

              <div className="player-metric-card">
                <span className="player-metric-label">Live Impact (+/-)</span>
                <span
                  className="player-metric-value"
                  style={{
                    color: plusMinus !== null ? (plusMinus > 0 ? '#00E676' : plusMinus < 0 ? '#FF3B30' : '#8E9BAE') : 'var(--court-text-muted)'
                  }}
                >
                  {plusMinus !== null ? (plusMinus > 0 ? `+${plusMinus}` : plusMinus) : '—'}
                </span>
              </div>

              <div className="player-metric-card">
                <span className="player-metric-label">PIE Efficiency</span>
                <span className="player-metric-value" style={{ color: pie !== null ? '#FFB800' : 'var(--court-text-muted)' }}>
                  {pie !== null ? `${pie}%` : '—'}
                </span>
              </div>
            </div>
          )}

          {/* Performance Splits */}
          {isFootball ? (
            <div className="player-splits-box">
              <span className="player-splits-title">Match Performance Splits</span>
              <div className="player-splits-grid">
                <div>
                  <span className="player-split-lbl">xG</span>
                  <span className="player-split-val">{formattedXg}</span>
                </div>
                <div>
                  <span className="player-split-lbl">Key Passes</span>
                  <span className="player-split-val">{footballKeyPasses}</span>
                </div>
                <div>
                  <span className="player-split-lbl">Shots</span>
                  <span className="player-split-val">{footballShots}</span>
                </div>
                <div>
                  <span className="player-split-lbl">{showSaves ? 'Saves' : 'MIN'}</span>
                  <span className="player-split-val">{showSaves ? footballSaves : footballMinutes}</span>
                </div>
              </div>
            </div>
          ) : isNFL ? (
            <div className="player-splits-box">
              <span className="player-splits-title">Season Performance Splits</span>
              <div className="player-splits-grid">
                <div>
                  <span className="player-split-lbl">TD</span>
                  <span className="player-split-val">{player.touchdowns ?? 0}</span>
                </div>
                <div>
                  <span className="player-split-lbl">POS</span>
                  <span className="player-split-val">{player.pos || player.position || '—'}</span>
                </div>
                <div>
                  <span className="player-split-lbl">EXP</span>
                  <span className="player-split-val">{player.experience ? `${player.experience} yrs` : 'Rookie'}</span>
                </div>
                <div>
                  <span className="player-split-lbl">AGE</span>
                  <span className="player-split-val">{player.age || '—'}</span>
                </div>
              </div>
            </div>
          ) : (
            <div className="player-splits-box">
              <span className="player-splits-title">Game Performance Splits</span>
              <div className="player-splits-grid">
                <div>
                  <span className="player-split-lbl">PTS</span>
                  <span className="player-split-val">{player.pts ?? (player.ppg !== undefined ? player.ppg : '—')}</span>
                </div>
                <div>
                  <span className="player-split-lbl">REB</span>
                  <span className="player-split-val">{player.reb ?? (player.rpg !== undefined ? player.rpg : '—')}</span>
                </div>
                <div>
                  <span className="player-split-lbl">AST</span>
                  <span className="player-split-val">{player.ast ?? (player.apg !== undefined ? player.apg : '—')}</span>
                </div>
                <div>
                  <span className="player-split-lbl">MIN</span>
                  <span className="player-split-val">{player.min || '—'}</span>
                </div>
              </div>
            </div>
          )}

          {/* Full Match Stats (Football API) */}
          {hasFootballMatchStatsSection && (
            <div className="player-splits-box player-full-stats-box" id="player-full-match-stats">
              <div className="player-full-stats-head">
                <span className="player-splits-title" style={{ marginBottom: 0 }}>
                  Full Match Stats
                </span>
                {fullStatsData && fullStatsData.totalStats > 0 && (
                  <div className="player-stats-mode-toggle" role="tablist" aria-label="Stats filter">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={statsFilter === 'active'}
                      className={`player-stats-mode-btn ${statsFilter === 'active' ? 'is-active' : ''}`}
                      onClick={() => setStatsFilter('active')}
                    >
                      Active ({fullStatsData.nonZeroCount})
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={statsFilter === 'all'}
                      className={`player-stats-mode-btn ${statsFilter === 'all' ? 'is-active' : ''}`}
                      onClick={() => setStatsFilter('all')}
                    >
                      All ({fullStatsData.totalStats})
                    </button>
                  </div>
                )}
              </div>

              {isUpcomingMatch ? (
                <p className="player-full-stats-note">
                  Match has not started yet — full player stats will appear after kickoff.
                </p>
              ) : fullStatsLoading ? (
                <>
                  {(footballShotsOnTarget !== undefined || footballFoulsCommitted !== undefined || footballFoulsSuffered !== undefined) && (
                    <div className="player-stat-category-grid" style={{ marginBottom: 4 }}>
                      {footballShotsOnTarget !== undefined && (
                        <div className="player-stat-item">
                          <span className="player-stat-item-label">Shots On Target</span>
                          <span className="player-stat-item-val num-tabular">{footballShotsOnTarget}</span>
                        </div>
                      )}
                      {footballFoulsCommitted !== undefined && (
                        <div className="player-stat-item">
                          <span className="player-stat-item-label">Fouls Committed</span>
                          <span className="player-stat-item-val num-tabular">{footballFoulsCommitted}</span>
                        </div>
                      )}
                      {footballFoulsSuffered !== undefined && (
                        <div className="player-stat-item">
                          <span className="player-stat-item-label">Fouls Suffered</span>
                          <span className="player-stat-item-val num-tabular">{footballFoulsSuffered}</span>
                        </div>
                      )}
                    </div>
                  )}
                  <div className="player-full-stats-loading" aria-busy="true" aria-label="Loading player match stats">
                    {Array.from({ length: 6 }).map((_, idx) => (
                      <div key={idx} className="player-stat-skeleton" />
                    ))}
                  </div>
                </>
              ) : fullStatsData && fullStatsData.totalStats > 0 ? (
                <>
                  <div className="player-stats-search-wrap">
                    <input
                      type="search"
                      value={statsSearch}
                      onChange={(e) => setStatsSearch(e.target.value)}
                      placeholder="Filter stats (e.g. xG, pass, tackle, aerial)…"
                      className="player-stats-search"
                      aria-label="Filter player match stats"
                    />
                  </div>

                  {!hasPlayed && statsFilter === 'active' && !statsSearch.trim() ? (
                    <p className="player-full-stats-note">
                      Did not feature in this match. Switch to <strong>All ({fullStatsData.totalStats})</strong> to inspect every API field.
                    </p>
                  ) : filteredCategories.length === 0 ? (
                    <p className="player-full-stats-note">
                      {statsSearch.trim()
                        ? `No stats matching "${statsSearch.trim()}".`
                        : 'No non-zero stats recorded yet.'}
                    </p>
                  ) : (
                    <div className="player-stat-categories">
                      {filteredCategories.map((cat) => (
                        <div key={cat.key} className="player-stat-category">
                          <div className="player-stat-category-header">
                            <span>{cat.label}</span>
                            <span className="player-stat-category-count">
                              {cat.stats.length}
                            </span>
                          </div>
                          <div className="player-stat-category-grid">
                            {cat.stats.map((st) => (
                              <div
                                key={`${cat.key}-${st.name}`}
                                className={`player-stat-item ${st.isNonZero ? '' : 'is-zero'}`}
                                title={st.description || st.label}
                              >
                                <span className="player-stat-item-label">{st.label}</span>
                                <span className="player-stat-item-val num-tabular">
                                  {st.displayValue}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <p className="player-full-stats-note">
                  {fullStatsError || 'Extended API stats are not available for this match.'}
                </p>
              )}
            </div>
          )}

          {/* CIR Impact Breakdown */}
          {hasBreakdown && (
            <div className="player-splits-box">
              <span className="player-splits-title" style={{ marginBottom: 0 }}>CIR Impact Breakdown</span>
              <div className="cir-tooltip-sections">
                {positiveEvents.length > 0 && (
                  <div className="cir-tooltip-section">
                    <div className="cir-tooltip-section-label cir-section-pos">Positive Impact</div>
                    <ul className="cir-tooltip-events">
                      {positiveEvents.map((ev, idx) => (
                        <li key={`modal-pos-${idx}-${ev?.minute ?? 'm'}`} className="cir-tooltip-event-row">
                          <span className="cir-event-minute num-tabular">
                            {formatMinute(ev?.minute, isFootball ? 'football' : 'basketball') || '—'}
                          </span>
                          <span className="cir-event-label">
                            {ev?.label || ev?.event_type || 'Positive play'}
                          </span>
                          <span className="cir-event-impact cir-impact-pos num-tabular">
                            {formatImpact(ev?.impact) ?? '+0.00'}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {negativeEvents.length > 0 && (
                  <div className="cir-tooltip-section">
                    <div className="cir-tooltip-section-label cir-section-neg">Negative Impact</div>
                    <ul className="cir-tooltip-events">
                      {negativeEvents.map((ev, idx) => (
                        <li key={`modal-neg-${idx}-${ev?.minute ?? 'm'}`} className="cir-tooltip-event-row">
                          <span className="cir-event-minute num-tabular">
                            {formatMinute(ev?.minute, isFootball ? 'football' : 'basketball') || '—'}
                          </span>
                          <span className="cir-event-label">
                            {ev?.label || ev?.event_type || 'Negative play'}
                          </span>
                          <span className="cir-event-impact cir-impact-neg num-tabular">
                            {formatImpact(ev?.impact) ?? '-0.00'}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Bio & Specs */}
          {(player.college || player.draft_year || player.height || player.country || player.weight || player.group) && (
            <div className="player-splits-box">
              <span className="player-splits-title">Bio &amp; Specs</span>
              <div className="player-splits-grid player-bio-grid">
                <div>
                  <span className="player-split-lbl">Height / Weight</span>
                  <span className="player-split-val" style={{ fontSize: '0.82rem' }}>
                    {player.height || '—'} {player.weight && player.weight !== '—' ? `• ${player.weight} lbs` : ''}
                  </span>
                </div>
                <div>
                  <span className="player-split-lbl">College / Origin</span>
                  <span className="player-split-val" style={{ fontSize: '0.82rem' }}>
                    {player.college && player.college !== '—' ? player.college : (player.country || '—')}
                  </span>
                </div>
                <div>
                  <span className="player-split-lbl">{isFootball ? 'Nationality' : isNFL ? 'Group / Status' : 'Draft'}</span>
                  <span className="player-split-val" style={{ fontSize: '0.82rem' }}>
                    {isFootball
                      ? (player.nationality || player.country || '—')
                      : isNFL
                        ? `${player.group || 'Offense'} • ${player.status || 'Active'}`
                        : (player.draft_year ? `${player.draft_year} R${player.draft_round || 1} #${player.draft_number || '—'}` : 'Undrafted')}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Fixed Footer */}
        <div className="player-modal-footer">
          {isFootball ? (
            <>
              <span>
                Position: {player.detailedPos || player.pos || player.position || 'Football'}
                {hasSaves ? ` • Saves: ${footballSaves}` : ''}
                {footballYellowCards > 0 ? ` • YC: ${footballYellowCards}` : ''}
                {footballRedCards > 0 ? ` • RC: ${footballRedCards}` : ''}
              </span>
              <span
                className="player-active-pill"
                style={{
                  background: '#091413',
                  color: '#b0e4cc',
                  borderColor: '#285a48',
                }}
              >
                {!hasPlayed ? 'Unused Sub' : isOnPitch ? 'On-Pitch Active' : 'Football Squad'}
              </span>
            </>
          ) : isNFL ? (
            <>
              <span>
                Position Group: {player.group || 'Active'} • {player.pos || 'NFL'}
              </span>
              <span className="player-active-pill" style={{ background: 'rgba(213, 10, 10, 0.2)', color: '#FF5252', borderColor: 'rgba(213, 10, 10, 0.4)' }}>
                NFL Active
              </span>
            </>
          ) : (
            <>
              <span>
                Field Goals: {player.fgm !== undefined ? player.fgm : '—'}/{player.fga !== undefined ? player.fga : '—'} ({fgPct ? `${fgPct}%` : '—%'})
              </span>
              <span className="player-active-pill">On-Court Active</span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default PlayerModal;
