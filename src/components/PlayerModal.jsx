import { useEffect } from 'react';
import { RatingBadge, formatImpact, formatMinute } from '../features/ratings';
import './PlayerModal.css';

function PlayerModal({ player, teamName, sport = 'nba', onClose }) {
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

  if (!player) return null;

  const isFootball = sport === 'football';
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
  const rawXg = player.xG ?? player.xg;
  const formattedXg = typeof rawXg === 'number' ? rawXg.toFixed(2) : (rawXg ?? '—');
  const isGK = String(player.pos || player.position || '').toUpperCase() === 'GK';
  const hasSaves = player.saves !== undefined && player.saves !== null;
  const showSaves = isGK && hasSaves;
  const footballMinutes = player.min ?? player.minutes ?? player.minutes_played ?? player.minutesPlayed ?? '—';

  const hasPM = typeof player.pm === 'number';
  const plusMinus = hasPM ? player.pm : null;

  const hasFG = player.fga > 0;
  const fgPct = hasFG ? ((player.fgm / player.fga) * 100).toFixed(1) : null;

  const pie = typeof player.pie === 'number' ? player.pie.toFixed(1) : null;
  const positiveEvents = Array.isArray(player.breakdown?.positive) ? player.breakdown.positive : [];
  const negativeEvents = Array.isArray(player.breakdown?.negative) ? player.breakdown.negative : [];
  const hasBreakdown = !isNFL && (positiveEvents.length > 0 || negativeEvents.length > 0);

  return (
    <div className="player-modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-labelledby="player-modal-title">
      <div className="glass-panel player-modal-content" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="player-modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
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
                {teamName || player.team || (isFootball ? 'Football' : isNFL ? 'NFL' : 'Player')} • #{player.num || player.number || player.jersey_number || '—'} • {player.pos || player.position || '—'}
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
                style={{ color: (player.goals ?? 0) > 0 ? '#b0e4cc' : 'var(--court-text-muted)' }}
              >
                {player.goals ?? '—'}
              </span>
            </div>

            <div className="player-metric-card">
              <span className="player-metric-label">Assists</span>
              <span
                className="player-metric-value"
                style={{ color: (player.assists ?? 0) > 0 ? '#b0e4cc' : 'var(--court-text-muted)' }}
              >
                {player.assists ?? '—'}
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
                <span className="player-split-val">{player.keyPasses ?? player.key_passes ?? '—'}</span>
              </div>
              <div>
                <span className="player-split-lbl">Shots</span>
                <span className="player-split-val">{player.shots ?? '—'}</span>
              </div>
              <div>
                <span className="player-split-lbl">{showSaves ? 'Saves' : 'MIN'}</span>
                <span className="player-split-val">{showSaves ? player.saves : footballMinutes}</span>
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

        {/* CIR Impact Breakdown */}
        {hasBreakdown && (
          <div className="player-splits-box" style={{ marginTop: '-4px' }}>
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
          <div className="player-splits-box" style={{ marginTop: '-4px' }}>
            <span className="player-splits-title">Bio &amp; Specs</span>
            <div className="player-splits-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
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

        {/* Footer */}
        <div className="player-modal-footer">
          {isFootball ? (
            <>
              <span>
                Position: {player.pos || player.position || 'Football'}{hasSaves ? ` • Saves: ${player.saves}` : ''}
              </span>
              <span
                className="player-active-pill"
                style={{
                  background: '#091413',
                  color: '#b0e4cc',
                  borderColor: '#285a48',
                }}
              >
                {isOnPitch ? 'On-Pitch Active' : 'Football Squad'}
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
