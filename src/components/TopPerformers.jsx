import { RatingBadge } from '../features/ratings';
import { shortenPlayerName, getPlayerInitials } from '../utils/playerName';
import './TopPerformers.css';

const COURT_SLOTS_5 = [
  { key: 'PG', label: 'PG', exact: ['PG'], fallback: ['G', 'G-F'], x: 50, y: 18 },
  { key: 'SF', label: 'SF', exact: ['SF'], fallback: ['F', 'G-F', 'F-G'], x: 18, y: 40 },
  { key: 'SG', label: 'SG', exact: ['SG'], fallback: ['G', 'G-F', 'F-G'], x: 82, y: 40 },
  { key: 'PF', label: 'PF', exact: ['PF'], fallback: ['F', 'F-C', 'C-F'], x: 26, y: 70 },
  { key: 'C', label: 'C', exact: ['C'], fallback: ['F-C', 'C-F', 'F'], x: 74, y: 70 },
];

function getScoreValue(player) {
  const hasRating = player?.hasParticipated !== false && typeof player?.rating === 'number' && Number.isFinite(player.rating);
  return {
    rating: hasRating ? player.rating : -Infinity,
    pts: Number(player?.pts || 0),
    reb: Number(player?.reb || 0),
    ast: Number(player?.ast || 0),
  };
}

function sortByPerformance(players) {
  return [...players].sort((a, b) => {
    const sa = getScoreValue(a);
    const sb = getScoreValue(b);
    if (sa.rating !== sb.rating) return sb.rating - sa.rating;
    if (sa.pts !== sb.pts) return sb.pts - sa.pts;
    return (sb.reb + sb.ast) - (sa.reb + sa.ast);
  });
}

function assignCourtPlayers(pool) {
  const sorted = sortByPerformance(
    pool.filter((p) => {
      if (!p || typeof p !== 'object') return false;
      const hasRating = p.hasParticipated !== false && typeof p.rating === 'number';
      return hasRating || Number(p.pts || 0) > 0 || Number(p.reb || 0) > 0 || Number(p.ast || 0) > 0;
    })
  );

  const used = new Set();
  const assigned = {};
  const pKey = (p, idx) => String(p.id ?? `${p.name}-${idx}`);

  // Pass 1: exact position match (PG, SG, SF, PF, C)
  for (const slot of COURT_SLOTS_5) {
    const hitIdx = sorted.findIndex((p, idx) => {
      if (used.has(pKey(p, idx))) return false;
      const pos = String(p.pos || p.position || '').toUpperCase().trim();
      return slot.exact.includes(pos);
    });
    if (hitIdx !== -1) {
      used.add(pKey(sorted[hitIdx], hitIdx));
      assigned[slot.key] = sorted[hitIdx];
    }
  }

  // Pass 2: compatible combo/generic positions (G, F, G-F, F-C)
  for (const slot of COURT_SLOTS_5) {
    if (assigned[slot.key]) continue;
    const hitIdx = sorted.findIndex((p, idx) => {
      if (used.has(pKey(p, idx))) return false;
      const pos = String(p.pos || p.position || '').toUpperCase().trim();
      return slot.fallback.includes(pos);
    });
    if (hitIdx !== -1) {
      used.add(pKey(sorted[hitIdx], hitIdx));
      assigned[slot.key] = sorted[hitIdx];
    }
  }

  // Pass 3: fill any remaining slot with highest-rated unassigned player
  for (const slot of COURT_SLOTS_5) {
    if (assigned[slot.key]) continue;
    const hitIdx = sorted.findIndex((p, idx) => !used.has(pKey(p, idx)));
    if (hitIdx !== -1) {
      used.add(pKey(sorted[hitIdx], hitIdx));
      assigned[slot.key] = sorted[hitIdx];
    }
  }

  return assigned;
}

function TopPerformers({ performers = [], onSelectPlayer }) {
  const safePool = Array.isArray(performers) ? performers : [];
  const slotPlayers = assignCourtPlayers(safePool);
  const hasPerformers = Object.keys(slotPlayers).length > 0;

  return (
    <div className="glass-panel top-performers-card">
      <div className="top-performers-header">
        <h3>
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="top-performers-icon"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="9" />
            <path d="M3.5 9.5h17" />
            <path d="M3.5 14.5h17" />
            <path d="M12 3v18" />
          </svg>
          <span>Top Performers</span>
        </h3>
        <span className="top-performers-sub">By position</span>
      </div>

      {hasPerformers ? (
        <div className="bball-court-wrap" role="group" aria-label="Top performers basketball court">
          {/* Broadcast tactical half-court diagram styled with active theme tokens */}
          <svg
            className="bball-court-svg"
            viewBox="0 0 320 270"
            preserveAspectRatio="xMidYMid meet"
            aria-hidden="true"
          >
            <defs>
              <radialGradient id="bball-court-glow" cx="50%" cy="84%" r="72%">
                <stop offset="0%" stopColor="var(--theme-secondary)" stopOpacity="0.22" />
                <stop offset="55%" stopColor="var(--theme-tertiary)" stopOpacity="0.08" />
                <stop offset="100%" stopColor="var(--theme-bg-deep)" stopOpacity="0" />
              </radialGradient>
            </defs>

            {/* Subtle arena spotlight wash */}
            <rect x="0" y="0" width="320" height="270" fill="url(#bball-court-glow)" />

            {/* Outer court boundary */}
            <rect
              x="12"
              y="10"
              width="296"
              height="250"
              rx="6"
              fill="none"
              stroke="var(--theme-text-secondary)"
              strokeOpacity="0.26"
              strokeWidth="1.25"
            />

            {/* Half-court center arc & subtle dot */}
            <path
              d="M124 10 A36 36 0 0 0 196 10"
              fill="var(--theme-secondary-bg)"
              fillOpacity="0.35"
              stroke="var(--theme-text-secondary)"
              strokeOpacity="0.28"
              strokeWidth="1.2"
            />
            <circle cx="160" cy="10" r="2.2" fill="var(--theme-accent)" fillOpacity="0.65" />

            {/* 3-point arc */}
            <path
              d="M36 260 L36 202 A124 124 0 0 1 284 202 L284 260"
              fill="none"
              stroke="var(--theme-text-secondary)"
              strokeOpacity="0.32"
              strokeWidth="1.35"
            />

            {/* Painted lane / key */}
            <rect
              x="112"
              y="144"
              width="96"
              height="116"
              fill="var(--theme-secondary-bg)"
              fillOpacity="0.72"
              stroke="var(--theme-text-secondary)"
              strokeOpacity="0.32"
              strokeWidth="1.25"
            />

            {/* Lane hash marks */}
            <g stroke="var(--theme-text-secondary)" strokeOpacity="0.28" strokeWidth="1.2">
              <line x1="107" y1="176" x2="112" y2="176" />
              <line x1="107" y1="198" x2="112" y2="198" />
              <line x1="107" y1="220" x2="112" y2="220" />
              <line x1="208" y1="176" x2="213" y2="176" />
              <line x1="208" y1="198" x2="213" y2="198" />
              <line x1="208" y1="220" x2="213" y2="220" />
            </g>

            {/* Free-throw circle (top solid, bottom dashed) */}
            <path
              d="M124 144 A36 36 0 0 1 196 144"
              fill="none"
              stroke="var(--theme-text-secondary)"
              strokeOpacity="0.32"
              strokeWidth="1.25"
            />
            <path
              d="M124 144 A36 36 0 0 0 196 144"
              fill="none"
              stroke="var(--theme-text-secondary)"
              strokeOpacity="0.2"
              strokeWidth="1.1"
              strokeDasharray="4 4"
            />

            {/* Restricted area arc */}
            <path
              d="M139 238 A21 21 0 0 1 181 238"
              fill="none"
              stroke="var(--theme-text-secondary)"
              strokeOpacity="0.28"
              strokeWidth="1.15"
            />

            {/* Backboard, rim & subtle center anchor */}
            <line
              x1="140"
              y1="246"
              x2="180"
              y2="246"
              stroke="var(--theme-text-secondary)"
              strokeOpacity="0.55"
              strokeWidth="2"
              strokeLinecap="round"
            />
            <line
              x1="160"
              y1="246"
              x2="160"
              y2="241"
              stroke="var(--theme-text-secondary)"
              strokeOpacity="0.55"
              strokeWidth="1.4"
            />
            <circle
              cx="160"
              cy="236"
              r="5.5"
              fill="none"
              stroke="var(--theme-accent)"
              strokeWidth="1.8"
            />
            <circle cx="160" cy="236" r="1.4" fill="var(--theme-accent)" />
          </svg>

          {COURT_SLOTS_5.map((slot) => {
            const p = slotPlayers[slot.key];
            if (!p) {
              return (
                <div
                  key={slot.key}
                  className="bball-court-node is-empty"
                  style={{ left: `${slot.x}%`, top: `${slot.y}%` }}
                  aria-label={`${slot.label} slot empty`}
                >
                  <div className="bball-court-avatar is-empty">{slot.label}</div>
                </div>
              );
            }

            const fullName = p.name || 'Player';
            const displayName = shortenPlayerName(fullName, 13);
            const initials = getPlayerInitials(fullName);
            const photoUrl = p.headshot || p.image || p.photo || '';
            const ringColor = p.color || 'var(--theme-accent)';

            return (
              <div
                key={slot.key}
                role="button"
                tabIndex={0}
                className="bball-court-node"
                style={{ left: `${slot.x}%`, top: `${slot.y}%` }}
                title={`${fullName} (${slot.label}) — ${p.pts ?? 0} PTS`}
                aria-label={`${fullName}, ${slot.label}`}
                onClick={() => onSelectPlayer && onSelectPlayer(p, p.team)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectPlayer && onSelectPlayer(p, p.team);
                  }
                }}
              >
                <div className="bball-court-avatar-wrap">
                  <div
                    className="bball-court-avatar"
                    style={{ borderColor: ringColor }}
                  >
                    {photoUrl ? (
                      <img src={photoUrl} alt={fullName} className="bball-court-avatar-img" loading="lazy" />
                    ) : (
                      <span>{initials}</span>
                    )}
                  </div>
                  <div className="bball-court-rating">
                    <RatingBadge ratingData={p} playerName={fullName} sport="basketball" size="sm" />
                  </div>
                </div>
                <span className="bball-court-name">{displayName}</span>
                <span className="bball-court-meta">
                  <span className="bball-court-pos">{slot.label}</span>
                  <span className="bball-court-sep">·</span>
                  <span>{p.pts ?? 0} PTS</span>
                </span>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="top-performers-empty">
          Top performers will appear on the court once game statistics accumulate.
        </div>
      )}
    </div>
  );
}

export default TopPerformers;
