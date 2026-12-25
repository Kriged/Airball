/**
 * Helpers for resolving match-worn football kit colors, preventing kit clashes
 * between home and away teams, and choosing legible shirt-number text colors.
 */

const KIT_CLASH_THRESHOLD = 115;

export function normalizeHexColor(raw) {
  const cleaned = String(raw || '').trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned.toLowerCase()}`;
  }
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    return `#${cleaned.split('').map((c) => c + c).join('').toLowerCase()}`;
  }
  return '';
}

function hexToRgb(hex) {
  const norm = normalizeHexColor(hex);
  if (!norm) return null;
  return [
    parseInt(norm.slice(1, 3), 16),
    parseInt(norm.slice(3, 5), 16),
    parseInt(norm.slice(5, 7), 16),
  ];
}

/**
 * Weighted perceptual RGB (redmean) distance between two hex colors.
 * Returns a large value when either color is invalid so we do not falsely clash.
 */
export function colorDistance(c1, c2) {
  const a = hexToRgb(c1);
  const b = hexToRgb(c2);
  if (!a || !b) return 999;
  const rmean = (a[0] + b[0]) / 2;
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.sqrt(
    (2 + rmean / 256) * dr * dr +
    4 * dg * dg +
    (2 + (255 - rmean) / 256) * db * db,
  );
}

export function isLightColor(hex) {
  const rgb = hexToRgb(hex);
  if (!rgb) return false;
  const luminance = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
  return luminance > 0.65;
}

/**
 * Return dark text for light kits (e.g. Ipswich cream, Everton white) and white
 * text for dark/saturated kits (e.g. Arsenal red, Man Utd blue, Brighton blue).
 */
export function getContrastTextColor(hex) {
  return isLightColor(hex) ? '#111827' : '#ffffff';
}

/**
 * Return a crisp border color for shirt badges on the green & white pitch.
 */
export function getKitBorderColor(hex, altColor = '') {
  if (isLightColor(hex)) {
    const normAlt = normalizeHexColor(altColor);
    if (normAlt && !isLightColor(normAlt)) return normAlt;
    return '#1f2937';
  }
  return '#ffffff';
}

/**
 * Resolve the effective home/away kit colors for a match.
 * Priority:
 *   1. Match-worn uniform colors (`homeKitColor` / `awayKitColor`) from ESPN Core API.
 *   2. Club primary colors (`homeColor` / `awayColor`).
 * If the two resolved colors still clash (distance < 115), switch the away side
 * to its alternate/away color (`awayAltColor` / `awayTeam.alternateColor`), or
 * a high-contrast neutral when no distinct away color is provided.
 */
export function resolveMatchKitColors(game) {
  const homePrimary = normalizeHexColor(game?.homeTeam?.color || game?.homeColor) || '#0d2b1c';
  const awayPrimary = normalizeHexColor(game?.awayTeam?.color || game?.awayColor) || '#285a48';
  const homeAlt = normalizeHexColor(game?.homeKitAltColor || game?.homeAltColor || game?.homeTeam?.alternateColor || game?.homeTeam?.altColor);
  const awayAlt = normalizeHexColor(game?.awayKitAltColor || game?.awayAltColor || game?.awayTeam?.alternateColor || game?.awayTeam?.altColor);

  let homeKit = normalizeHexColor(game?.homeKitColor) || homePrimary;
  let awayKit = normalizeHexColor(game?.awayKitColor) || awayPrimary;

  if (colorDistance(homeKit, awayKit) < KIT_CLASH_THRESHOLD) {
    const candidateAlt = normalizeHexColor(game?.awayAltColor || game?.awayTeam?.alternateColor || game?.awayTeam?.altColor || awayAlt);
    if (candidateAlt && colorDistance(homeKit, candidateAlt) >= KIT_CLASH_THRESHOLD) {
      awayKit = candidateAlt;
    } else {
      awayKit = isLightColor(homeKit) ? '#1e293b' : '#f8fafc';
    }
  }

  return {
    home: homeKit,
    away: awayKit,
    homeAlt,
    awayAlt,
  };
}

function getRelativeLuminance(hex) {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0;
  return (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
}

function isVisibleOnDarkSurface(hex, surfaceHex = '#11241f') {
  const norm = normalizeHexColor(hex);
  if (!norm) return false;
  return getRelativeLuminance(norm) >= 0.08 && colorDistance(norm, surfaceHex) >= 65;
}

/**
 * Resolve high-contrast match-worn kit colors specifically for the dark
 * momentum wave panel (keeps home & away clearly distinct AND clearly visible
 * against both the Football forest-green surface and Mono dark surface).
 */
export function resolveMomentumColors(game, surfaceHex = '#11241f') {
  const resolved = resolveMatchKitColors(game);
  let home = resolved.home;
  let away = resolved.away;

  if (!isVisibleOnDarkSurface(home, surfaceHex)) {
    if (
      resolved.homeAlt
      && isVisibleOnDarkSurface(resolved.homeAlt, surfaceHex)
      && colorDistance(resolved.homeAlt, away) >= KIT_CLASH_THRESHOLD
    ) {
      home = resolved.homeAlt;
    } else {
      home = isLightColor(away) ? '#60a5fa' : '#e5e7eb';
    }
  }

  if (!isVisibleOnDarkSurface(away, surfaceHex)) {
    if (
      resolved.awayAlt
      && isVisibleOnDarkSurface(resolved.awayAlt, surfaceHex)
      && colorDistance(resolved.awayAlt, home) >= KIT_CLASH_THRESHOLD
    ) {
      away = resolved.awayAlt;
    } else {
      away = isLightColor(home) ? '#94a3b8' : '#e5e7eb';
    }
  }

  if (colorDistance(home, away) < KIT_CLASH_THRESHOLD) {
    if (
      resolved.awayAlt
      && isVisibleOnDarkSurface(resolved.awayAlt, surfaceHex)
      && colorDistance(resolved.awayAlt, home) >= KIT_CLASH_THRESHOLD
    ) {
      away = resolved.awayAlt;
    } else {
      away = isLightColor(home) ? '#64748b' : '#f1f5f9';
    }
  }

  return { home, away };
}
