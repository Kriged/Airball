import { Link } from 'react-router-dom';
import { RatingBadge, mergePlayerRating } from '../../features/ratings';
import { shortenPlayerName, getPlayerInitials } from '../../utils/playerName';
import { classifyDetailedPosition } from './footballFormation';
import { getContrastTextColor, getKitBorderColor, isLightColor } from './kitColors';
import LoadingState from '../LoadingState';
import FootballCrest from './FootballCrest';

const PITCH_SLOTS_433 = [
  { key: 'ST', label: 'ST', group: 'FWD', exact: ['ST', 'CF', 'LS', 'RS', 'F', 'FW'], x: 50, y: 14 },
  { key: 'LW', label: 'LW', group: 'FWD', exact: ['LW', 'LF', 'AML', 'LAM'], x: 18, y: 22 },
  { key: 'RW', label: 'RW', group: 'FWD', exact: ['RW', 'RF', 'AMR', 'RAM'], x: 82, y: 22 },
  { key: 'LCM', label: 'CM', group: 'MID', exact: ['LCM', 'CM', 'CAM', 'AM', 'CDM', 'DM', 'LM', 'M', 'MF'], x: 24, y: 46 },
  { key: 'CM', label: 'CM', group: 'MID', exact: ['CDM', 'DM', 'CM', 'CAM', 'AM', 'M', 'MF'], x: 50, y: 51 },
  { key: 'RCM', label: 'CM', group: 'MID', exact: ['RCM', 'CM', 'CAM', 'AM', 'CDM', 'DM', 'RM', 'M', 'MF'], x: 76, y: 46 },
  { key: 'LB', label: 'LB', group: 'DEF', exact: ['LB', 'LWB', 'DL', 'LD'], x: 14, y: 71 },
  { key: 'LCB', label: 'CB', group: 'DEF', exact: ['LCB', 'CB', 'CD', 'D', 'DF', 'DC'], x: 37, y: 74 },
  { key: 'RCB', label: 'CB', group: 'DEF', exact: ['RCB', 'CB', 'CD', 'D', 'DF', 'DC'], x: 63, y: 74 },
  { key: 'RB', label: 'RB', group: 'DEF', exact: ['RB', 'RWB', 'DR', 'RD'], x: 86, y: 71 },
  { key: 'GK', label: 'GK', group: 'GK', exact: ['GK', 'G', 'GOALKEEPER'], x: 50, y: 90 },
];

function classifyFootballPosition(player) {
  // Prefer formation-resolved `tacticalPos` (fixes ESPN 4-2-3-1 where CDMs are labeled LM/RM).
  if (player?.tacticalPos) {
    const resolved = classifyDetailedPosition({
      detailedPosition: player.tacticalPos,
      position: player.tacticalPos,
    });
    if (['LW', 'RW', 'LAM', 'RAM', 'AML', 'AMR'].includes(resolved.token)) {
      return { token: resolved.token, group: 'FWD', side: resolved.side };
    }
    return resolved;
  }

  const info = classifyDetailedPosition(player);
  if (['LAM', 'RAM', 'AML', 'AMR', 'LW', 'RW', 'LF', 'RF'].includes(info.token)) {
    return { ...info, group: 'FWD' };
  }
  return info;
}

function getNumericRating(p) {
  if (p?.has_participated === false || p?.hasParticipated === false) return -1;
  const val = p?.rating ?? p?.seasonRating;
  const num = Number(val);
  return Number.isFinite(num) ? num : -1;
}

function assignPitchPlayers(pool) {
  const participated = pool.filter((p) => p?.has_participated !== false && p?.hasParticipated !== false);
  const effectivePool = participated.length > 0 ? participated : pool;

  const sorted = [...effectivePool].sort((a, b) => {
    const rd = getNumericRating(b) - getNumericRating(a);
    if (Math.abs(rd) > 0.001) return rd;
    const ga = (Number(b.goals || 0) + Number(b.assists || 0)) - (Number(a.goals || 0) + Number(a.assists || 0));
    if (ga !== 0) return ga;
    return Number(b.minutes_played || b.minutes || 0) - Number(a.minutes_played || a.minutes || 0);
  });

  const used = new Set();
  const assigned = {};

  const playerKey = (p, idx) => String(p.id ?? p.player_id ?? p.playerId ?? `${p.name}-${idx}`);

  // Pass 1: exact tactical position match (highest rated first)
  for (const slot of PITCH_SLOTS_433) {
    const hitIdx = sorted.findIndex((p, idx) => {
      const k = playerKey(p, idx);
      if (used.has(k)) return false;
      const { token } = classifyFootballPosition(p);
      return slot.exact.includes(token);
    });
    if (hitIdx !== -1) {
      used.add(playerKey(sorted[hitIdx], hitIdx));
      assigned[slot.key] = sorted[hitIdx];
    }
  }

  // Pass 2: same positional group (GK / DEF / MID / FWD)
  for (const slot of PITCH_SLOTS_433) {
    if (assigned[slot.key]) continue;
    const hitIdx = sorted.findIndex((p, idx) => {
      const k = playerKey(p, idx);
      if (used.has(k)) return false;
      return classifyFootballPosition(p).group === slot.group;
    });
    if (hitIdx !== -1) {
      used.add(playerKey(sorted[hitIdx], hitIdx));
      assigned[slot.key] = sorted[hitIdx];
    }
  }

  // Pass 3: fill remaining slots with highest-rated unassigned players
  for (const slot of PITCH_SLOTS_433) {
    if (assigned[slot.key]) continue;
    const hitIdx = sorted.findIndex((p, idx) => !used.has(playerKey(p, idx)));
    if (hitIdx !== -1) {
      used.add(playerKey(sorted[hitIdx], hitIdx));
      assigned[slot.key] = sorted[hitIdx];
    }
  }

  return assigned;
}

/**
 * Top-rated football performers rendered on a green & white 4-3-3 football pitch.
 * Shows the highest-rated player in each position: ST, LW, RW, 3 CM, LB, 2 CB, RB, GK.
 * Clicking any player node opens the shared PlayerModal via `onSelectPlayer`.
 */
export function FootballTopPerformers({
  performers = [],
  liveRatings = {},
  lastDeltas = {},
  onSelectPlayer,
  sublabel = 'BEST XI (4-3-3)',
  loading = false,
}) {
  const mergedPool = [];
  const seen = new Set();
  for (const raw of Array.isArray(performers) ? performers : []) {
    if (!raw || typeof raw !== 'object') continue;
    const p = mergePlayerRating(raw, liveRatings);
    const dedupeKey = String(p.id ?? p.player_id ?? p.playerId ?? p.name ?? '').toLowerCase();
    if (!dedupeKey || seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    mergedPool.push(p);
  }

  const slotPlayers = assignPitchPlayers(mergedPool);
  const hasAnyPlayer = mergedPool.length > 0;

  return (
    <section className="fb-card fb-card-padded" aria-label="Top performers">
      <div className="fb-card-header">
        <h3 className="fb-card-title">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="#b0e4cc" aria-hidden="true">
            <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
          </svg>
          <span>Top Performers</span>
        </h3>
        <span className="fb-card-sublabel">{sublabel}</span>
      </div>

      {loading ? (
        <LoadingState
          variant="table"
          count={4}
          showLabel={false}
          tone="football"
          label="Loading top performers..."
        />
      ) : !hasAnyPlayer ? (
        <div className="fb-empty-state" style={{ padding: '20px 10px' }}>
          <p>Top-rated players will appear on the pitch once match ratings load.</p>
        </div>
      ) : (
        <div className="fb-pitch-wrap" role="group" aria-label="Top performers football pitch">
          {/* Green mowing stripes + crisp white SVG pitch markings */}
          <svg
            className="fb-pitch-svg"
            viewBox="0 0 320 420"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {/* Touchline boundary */}
            <rect x="8" y="8" width="304" height="404" rx="4" fill="none" stroke="rgba(255,255,255,0.88)" strokeWidth="2.2" />
            {/* Halfway line & center circle */}
            <line x1="8" y1="210" x2="312" y2="210" stroke="rgba(255,255,255,0.82)" strokeWidth="1.8" />
            <circle cx="160" cy="210" r="42" fill="none" stroke="rgba(255,255,255,0.82)" strokeWidth="1.8" />
            <circle cx="160" cy="210" r="3" fill="rgba(255,255,255,0.9)" />
            {/* Top penalty box & 6-yard box */}
            <rect x="74" y="8" width="172" height="68" fill="none" stroke="rgba(255,255,255,0.82)" strokeWidth="1.8" />
            <rect x="116" y="8" width="88" height="24" fill="none" stroke="rgba(255,255,255,0.82)" strokeWidth="1.6" />
            <circle cx="160" cy="54" r="2.5" fill="rgba(255,255,255,0.9)" />
            <path d="M126 76 A38 38 0 0 0 194 76" fill="none" stroke="rgba(255,255,255,0.8)" strokeWidth="1.6" />
            {/* Bottom penalty box & 6-yard box */}
            <rect x="74" y="344" width="172" height="68" fill="none" stroke="rgba(255,255,255,0.82)" strokeWidth="1.8" />
            <rect x="116" y="388" width="88" height="24" fill="none" stroke="rgba(255,255,255,0.82)" strokeWidth="1.6" />
            <circle cx="160" cy="366" r="2.5" fill="rgba(255,255,255,0.9)" />
            <path d="M126 344 A38 38 0 0 1 194 344" fill="none" stroke="rgba(255,255,255,0.8)" strokeWidth="1.6" />
            {/* Corner arcs */}
            <path d="M8 20 A12 12 0 0 0 20 8" fill="none" stroke="rgba(255,255,255,0.72)" strokeWidth="1.4" />
            <path d="M300 8 A12 12 0 0 0 312 20" fill="none" stroke="rgba(255,255,255,0.72)" strokeWidth="1.4" />
            <path d="M8 400 A12 12 0 0 1 20 412" fill="none" stroke="rgba(255,255,255,0.72)" strokeWidth="1.4" />
            <path d="M300 412 A12 12 0 0 1 312 400" fill="none" stroke="rgba(255,255,255,0.72)" strokeWidth="1.4" />
          </svg>

          {PITCH_SLOTS_433.map((slot) => {
            const p = slotPlayers[slot.key];
            if (!p) {
              return (
                <div
                  key={slot.key}
                  className="fb-pitch-node is-empty"
                  style={{ left: `${slot.x}%`, top: `${slot.y}%` }}
                  aria-label={`${slot.label} slot empty`}
                >
                  <div className="fb-pitch-avatar is-empty">{slot.label}</div>
                </div>
              );
            }

            const pid = p.id ?? p.player_id ?? p.playerId;
            const teamName = p.team || p.teamName || '';
            const fullName = p.name || 'Player';
            const displayName = shortenPlayerName(fullName, 12);
            const photoUrl = p.photo || p.image || p.headshot || '';
            const initials = getPlayerInitials(fullName);
            const badgeColor = p.color || p.teamColor || '#0b2217';
            const badgeAltColor = p.altColor || p.teamAltColor || '';
            const badgeBorder = getKitBorderColor(badgeColor, badgeAltColor);
            const badgeTextColor = getContrastTextColor(badgeColor);
            const badgeTextShadow = isLightColor(badgeColor) ? 'none' : undefined;

            return (
              <div
                key={slot.key}
                role="button"
                tabIndex={0}
                className="fb-pitch-node"
                style={{ left: `${slot.x}%`, top: `${slot.y}%` }}
                title={`${fullName} (${slot.label})`}
                aria-label={`${fullName}, ${slot.label}`}
                onClick={() => onSelectPlayer?.(p, teamName)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectPlayer?.(p, teamName);
                  }
                }}
              >
                <div className="fb-pitch-avatar-wrap">
                  <div
                    className="fb-pitch-avatar"
                    style={{
                      borderColor: badgeBorder,
                      background: badgeColor,
                      color: badgeTextColor,
                      textShadow: badgeTextShadow,
                    }}
                  >
                    {photoUrl ? (
                      <img src={photoUrl} alt={fullName} className="fb-pitch-avatar-img" loading="lazy" />
                    ) : (
                      <span>{p.number ? p.number : initials}</span>
                    )}
                  </div>
                  <div className="fb-pitch-rating">
                    <RatingBadge
                      ratingData={p}
                      playerName={fullName}
                      lastDelta={pid != null ? lastDeltas?.[pid] : undefined}
                      sport="football"
                      size="sm"
                    />
                  </div>
                </div>
                <span className="fb-pitch-name">{displayName}</span>
                <span className="fb-pitch-pos-label">{slot.label}</span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function sanitizeHexColor(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/^#+/, '');
  if (/^[0-9a-fA-F]{3}$/.test(cleaned) || /^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned}`;
  }
  return null;
}

/**
 * Compact top-6 league table widget linking to team pages and /football/standings.
 */
export function FootballMiniTable({ table = [], leagueName = 'League Table', loading = false }) {
  const rows = (Array.isArray(table) ? table : []).slice(0, 6);

  return (
    <section className="fb-card fb-card-padded" aria-label={`${leagueName} mini table`}>
      <div className="fb-card-header">
        <h3 className="fb-card-title">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <line x1="3" y1="9" x2="21" y2="9" />
            <line x1="9" y1="21" x2="9" y2="9" />
          </svg>
          <span>{leagueName}</span>
        </h3>
        <span className="fb-card-sublabel">TOP 6</span>
      </div>

      {loading ? (
        <LoadingState
          variant="table"
          count={4}
          showLabel={false}
          tone="football"
          label={`Loading ${leagueName} standings...`}
        />
      ) : rows.length === 0 ? (
        <div className="fb-empty-state" style={{ padding: '20px 10px' }}>
          <p>Standings data is currently unavailable.</p>
        </div>
      ) : (
        <div className="fb-mini-table-wrap">
          <table className="fb-mini-table">
            <thead>
              <tr>
                <th>#</th>
                <th className="is-left">Club</th>
                <th>P</th>
                <th>GD</th>
                <th>Pts</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, idx) => {
                const pos = row.pos ?? row.position ?? row.rank ?? idx + 1;
                const teamName = row.team || row.teamName || row.name || 'Club';
                const teamAbbr = row.abbr || row.teamAbbr || teamName.slice(0, 3).toUpperCase();
                const teamSlug =
                  row.teamSlug ||
                  row.slug ||
                  String(teamName).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
                const played = row.played ?? row.mp ?? row.p ?? 0;
                const gd = Number(row.gd ?? row.goalDiff ?? row.goalDifference ?? 0);
                const pts = row.pts ?? row.points ?? 0;
                const zoneColor = sanitizeHexColor(row.zoneColor);

                return (
                  <tr key={teamSlug || idx}>
                    <td
                      className={`fb-mini-table-pos ${!zoneColor && pos <= 4 ? 'is-top' : ''}`}
                      style={
                        zoneColor
                          ? { boxShadow: `inset 3px 0 0 ${zoneColor}`, color: zoneColor }
                          : undefined
                      }
                    >
                      {pos}
                    </td>
                    <td className="is-left">
                      <Link to={`/football/teams/${teamSlug}`} className="fb-mini-table-team-link">
                        <FootballCrest
                          abbr={teamAbbr}
                          name={teamName}
                          color={row.color || row.teamColor || ''}
                          logo={row.logo || ''}
                          size="sm"
                        />
                        <span>{row.shortName || teamAbbr}</span>
                      </Link>
                    </td>
                    <td>{played}</td>
                    <td>{gd > 0 ? `+${gd}` : gd}</td>
                    <td className="fb-mini-table-pts">{pts}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="fb-mini-table-footer">
        <Link to="/football/standings" className="fb-view-all-link">
          View Full Table →
        </Link>
      </div>
    </section>
  );
}
