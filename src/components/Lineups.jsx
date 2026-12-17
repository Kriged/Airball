import { RatingBadge } from '../features/ratings';
import './Lineups.css';

function selectOnCourtFive(roster) {
  if (!Array.isArray(roster)) return [];
  const onPitch = roster.filter((p) => p.isOnPitch || p.is_on_pitch);
  if (onPitch.length > 0) {
    return onPitch.slice(0, 5);
  }
  return roster.slice(0, 5);
}

function Lineups({ homeTeamName, awayTeamName, homeRoster = [], awayRoster = [], homeColor, awayColor, onSelectPlayer }) {
  // Prefer players marked on-pitch (up to 5), else fall back to first 5
  const homeFive = selectOnCourtFive(homeRoster);
  const awayFive = selectOnCourtFive(awayRoster);

  const renderCard = (p, teamName, color) => {
    const pm = typeof p.pm === 'number' ? p.pm : null;

    return (
      <div
        key={p.id || p.name}
        className="oncourt-player-card"
        onClick={() => onSelectPlayer && onSelectPlayer(p, teamName)}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div
            className="oncourt-jersey-box"
            style={{
              background: `${color || '#FF5722'}25`,
              color: color || '#FF5722',
              borderColor: `${color || '#FF5722'}50`
            }}
          >
            {p.num || p.number || '—'}
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span className="oncourt-player-name">{p.name}</span>
              <RatingBadge ratingData={p} playerName={p.name} sport="basketball" size="sm" />
            </div>
            <span className="oncourt-player-meta">
              {p.pos || 'F'} {p.pf !== undefined ? `• ${p.pf}F` : ''} {p.min ? `• ${p.min}` : ''}
            </span>
          </div>
        </div>

        <div style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>
          <div style={{ fontWeight: 800, fontSize: '0.85rem', color: '#FFFFFF' }}>
            {p.pts !== undefined ? `${p.pts} PTS` : '—'}
          </div>
          {pm !== null && (
            <div style={{ fontSize: '0.7rem', color: pm >= 0 ? '#00E676' : '#FF3B30' }}>
              {pm >= 0 ? `+${pm}` : pm}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="lineups-grid">
      {/* Away Team 5 */}
      <div className="glass-panel lineups-panel">
        <div className="lineups-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span
              style={{
                width: 10,
                height: 10,
                borderRadius: '50%',
                background: awayColor || '#FF5722'
              }}
            />
            <h3>{awayTeamName} • On-Court 5</h3>
          </div>
          <span className="lineups-status-badge">ON FLOOR</span>
        </div>

        <div className="lineups-list">
          {awayFive.length > 0 ? (
            awayFive.map((p) => renderCard(p, awayTeamName, awayColor))
          ) : (
            <div style={{ padding: '24px 8px', textAlign: 'center', color: 'var(--court-text-muted)', fontSize: '0.75rem', fontStyle: 'italic' }}>
              Lineup data will be available on tip-off.
            </div>
          )}
        </div>
      </div>

      {/* Home Team 5 */}
      <div className="glass-panel lineups-panel">
        <div className="lineups-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span
              style={{
                width: 10,
                height: 10,
                borderRadius: '50%',
                background: homeColor || '#FF5722'
              }}
            />
            <h3>{homeTeamName} • On-Court 5</h3>
          </div>
          <span className="lineups-status-badge">ON FLOOR</span>
        </div>

        <div className="lineups-list">
          {homeFive.length > 0 ? (
            homeFive.map((p) => renderCard(p, homeTeamName, homeColor))
          ) : (
            <div style={{ padding: '24px 8px', textAlign: 'center', color: 'var(--court-text-muted)', fontSize: '0.75rem', fontStyle: 'italic' }}>
              Lineup data will be available on tip-off.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default Lineups;
