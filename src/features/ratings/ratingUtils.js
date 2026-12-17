/**
 * CIR v1.0 rating tier, formatting, and snapshot merge utilities.
 */

export const RATING_TIERS = {
  elite: {
    tier: 'elite',
    label: 'Elite',
    color: '#38BDF8',
    bgColor: '#0b1922',
    borderColor: '#1c4a63',
    textColor: '#38BDF8',
  },
  strong: {
    tier: 'strong',
    label: 'Strong',
    color: '#00E676',
    bgColor: '#071c11',
    borderColor: '#134e30',
    textColor: '#00E676',
  },
  solid: {
    tier: 'solid',
    label: 'Solid',
    color: '#FFB800',
    bgColor: '#1a1405',
    borderColor: '#4d3a0c',
    textColor: '#FFB800',
  },
  below: {
    tier: 'below',
    label: 'Below Avg',
    color: '#FB923C',
    bgColor: '#1f1208',
    borderColor: '#542d10',
    textColor: '#FB923C',
  },
  poor: {
    tier: 'poor',
    label: 'Poor',
    color: '#FF3B30',
    bgColor: '#1b0908',
    borderColor: '#591612',
    textColor: '#FF3B30',
  },
  inactive: {
    tier: 'inactive',
    label: '—',
    color: '#525252',
    bgColor: '#141414',
    borderColor: '#242424',
    textColor: '#737373',
  },
};

function toFiniteNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

/**
 * Map a CIR rating on [1.0, 10.0] to its visual tier metadata.
 * Rounds to 1 decimal place first so the tier always matches the displayed digit.
 *
 * @param {number|null|undefined} rating
 * @param {boolean} [hasParticipated=true]
 * @returns {{ tier: string, label: string, color: string, bgColor: string, borderColor: string, textColor: string }}
 */
export function getRatingTier(rating, hasParticipated = true) {
  if (hasParticipated === false) {
    return RATING_TIERS.inactive;
  }

  const num = toFiniteNumber(rating);
  if (num === null) {
    return RATING_TIERS.inactive;
  }

  const rounded = Math.round(Math.min(10, Math.max(1, num)) * 10) / 10;

  if (rounded >= 8.5) return RATING_TIERS.elite;
  if (rounded >= 7.0) return RATING_TIERS.strong;
  if (rounded >= 6.0) return RATING_TIERS.solid;
  if (rounded >= 5.0) return RATING_TIERS.below;
  return RATING_TIERS.poor;
}

/**
 * Format a numeric rating to 1 decimal place (e.g., '8.9') or '—' when inactive.
 *
 * @param {number|null|undefined} rating
 * @param {boolean} [hasParticipated=true]
 * @returns {string}
 */
export function formatRating(rating, hasParticipated = true) {
  if (hasParticipated === false) return '—';

  const num = toFiniteNumber(rating);
  if (num === null) return '—';

  const clamped = Math.min(10, Math.max(1, num));
  const rounded = Math.round(clamped * 10) / 10;
  return rounded.toFixed(1);
}

/**
 * Format a rating delta (e.g., '+0.2', '-0.3'), or null when 0 or absent.
 *
 * @param {number|null|undefined} delta
 * @returns {string|null}
 */
export function formatDelta(delta) {
  const num = toFiniteNumber(delta);
  if (num === null) return null;

  const rounded = Math.round(num * 10) / 10;
  if (rounded === 0) return null;

  return rounded > 0 ? `+${rounded.toFixed(1)}` : rounded.toFixed(1);
}

/**
 * Format a signed event impact value to 2 decimal places (e.g., '+0.28', '-0.05').
 *
 * @param {number|null|undefined} impact
 * @returns {string|null}
 */
export function formatImpact(impact) {
  const num = toFiniteNumber(impact);
  if (num === null) return null;

  const rounded = Math.round(num * 100) / 100;
  if (rounded > 0) return `+${rounded.toFixed(2)}`;
  if (rounded < 0) return rounded.toFixed(2);
  return '0.00';
}

/**
 * Format an elapsed match minute stamp (e.g., "24'", "67.5'").
 *
 * @param {number|null|undefined} minute
 * @param {string} [sport='basketball']
 * @returns {string}
 */
export function formatMinute(minute, sport = 'basketball') {
  const num = toFiniteNumber(minute);
  if (num === null) return '';

  const normalizedSport = String(sport || 'basketball').toLowerCase();
  const safeMin = Math.max(0, num);
  const roundedOneDecimal = Math.round(safeMin * 10) / 10;

  if (Math.abs(roundedOneDecimal - Math.round(roundedOneDecimal)) < 0.05) {
    return `${Math.round(roundedOneDecimal)}'`;
  }

  // Football stoppage/half minutes, basketball clock minutes, NFL game minutes, and UFC fight minutes all render cleanly as 1-decimal stamps
  if (
    normalizedSport === 'football' ||
    normalizedSport === 'soccer' ||
    normalizedSport === 'basketball' ||
    normalizedSport === 'nba' ||
    normalizedSport === 'nfl' ||
    normalizedSport === 'ufc'
  ) {
    return `${roundedOneDecimal.toFixed(1)}'`;
  }

  return `${roundedOneDecimal.toFixed(1)}'`;
}

/**
 * Shallow-merge a RATING_SNAPSHOT or RATING_UPDATE payload (`payload.players`)
 * into an existing `{ [playerId]: playerRatingObj }` map without mutating inputs.
 *
 * @param {Record<string, object>|null|undefined} prevMap
 * @param {{ type?: string, players?: Record<string, object> }|null|undefined} payload
 * @returns {Record<string, object>}
 */
export function mergeRatingSnapshot(prevMap, payload) {
  const base = prevMap && typeof prevMap === 'object' ? prevMap : {};
  if (!payload || typeof payload !== 'object') {
    return { ...base };
  }

  const incomingPlayers = payload.players;
  if (!incomingPlayers || typeof incomingPlayers !== 'object') {
    return { ...base };
  }

  const next = { ...base };

  for (const [playerId, playerObj] of Object.entries(incomingPlayers)) {
    if (!playerObj || typeof playerObj !== 'object') continue;
    const prevPlayer = base[playerId] && typeof base[playerId] === 'object' ? base[playerId] : null;

    next[playerId] = {
      ...(prevPlayer || {}),
      ...playerObj,
      player_id: playerObj.player_id ?? prevPlayer?.player_id ?? playerId,
      breakdown: playerObj.breakdown ?? prevPlayer?.breakdown ?? { positive: [], negative: [] },
    };
  }

  return next;
}

/**
 * Merge a live CIR rating entry (`liveRatings[player.id]`) onto a boxscore player
 * object, preferring live CIR fields when present and falling back to boxscore fields.
 *
 * @param {object} player
 * @param {Record<string, object>|null|undefined} liveRatings
 * @returns {object}
 */
export function mergePlayerRating(player, liveRatings) {
  if (!player || typeof player !== 'object') return player;
  const playerId = player.id ?? player.player_id ?? player.playerId;
  const live = playerId != null && liveRatings ? liveRatings[playerId] : null;
  const hasCirRating = player.cirRating !== undefined && player.cirRating !== null;
  const baseRating = hasCirRating ? player.cirRating : player.rating;

  if (!live || typeof live !== 'object') {
    const needsDeltaFallback = player.delta == null && player.ratingDelta != null;
    if (hasCirRating || needsDeltaFallback) {
      return {
        ...player,
        ...(hasCirRating ? { rating: player.cirRating } : {}),
        ...(needsDeltaFallback ? { delta: player.ratingDelta } : {}),
      };
    }
    return player;
  }

  const rating =
    live.rating !== undefined
      ? live.rating
      : live.cirRating !== undefined
        ? live.cirRating
        : baseRating;
  const delta = live.delta ?? live.ratingDelta ?? player.delta ?? player.ratingDelta ?? null;
  const zScore = live.z_score ?? live.zScore ?? player.z_score ?? player.zScore ?? null;
  const isProvisional =
    live.is_provisional ?? live.isProvisional ?? player.is_provisional ?? player.isProvisional;
  const hasParticipated =
    live.has_participated ?? live.hasParticipated ?? player.has_participated ?? player.hasParticipated;
  const minutesPlayed =
    live.minutes_played ?? live.minutesPlayed ?? player.minutes_played ?? player.minutesPlayed;
  const isOnPitch =
    live.is_on_pitch ?? live.isOnPitch ?? player.is_on_pitch ?? player.isOnPitch;
  const breakdown = live.breakdown ?? player.breakdown;

  return {
    ...player,
    ...(rating !== undefined ? { rating } : {}),
    delta,
    ...(zScore !== null && zScore !== undefined ? { z_score: zScore, zScore } : {}),
    ...(isProvisional !== undefined ? { is_provisional: isProvisional, isProvisional } : {}),
    ...(hasParticipated !== undefined ? { has_participated: hasParticipated, hasParticipated } : {}),
    ...(minutesPlayed !== undefined ? { minutes_played: minutesPlayed, minutesPlayed } : {}),
    ...(isOnPitch !== undefined ? { is_on_pitch: isOnPitch, isOnPitch } : {}),
    ...(breakdown !== undefined ? { breakdown } : {}),
  };
}

/**
 * Merge live CIR rating entries onto an entire roster array.
 *
 * @param {Array<object>|null|undefined} roster
 * @param {Record<string, object>|null|undefined} liveRatings
 * @returns {Array<object>}
 */
export function mergeRosterRatings(roster, liveRatings) {
  if (!Array.isArray(roster)) return [];
  return roster.map((player) => mergePlayerRating(player, liveRatings));
}
