/**
 * Shorten player display names cleanly for compact pitch/court overlays.
 * Leaves names at or below `maxLen` intact; otherwise uses initial + surname
 * or truncated surname so labels never overlap on the graphic.
 */
export function shortenPlayerName(rawName, maxLen = 13) {
  const name = String(rawName || '').trim();
  if (!name) return 'TBD';
  if (name.length <= maxLen) return name;

  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    return `${parts[0].slice(0, Math.max(4, maxLen - 1))}.`;
  }

  // Handle suffixes like Jr., Sr., II, III
  const suffixes = new Set(['jr', 'jr.', 'sr', 'sr.', 'ii', 'iii', 'iv']);
  let last = parts[parts.length - 1];
  if (suffixes.has(last.toLowerCase()) && parts.length >= 2) {
    last = parts[parts.length - 2];
  }

  const initialForm = `${parts[0][0]}. ${last}`;
  if (initialForm.length <= maxLen) return initialForm;
  if (last.length <= maxLen) return last;
  return `${last.slice(0, Math.max(4, maxLen - 1))}.`;
}

export function getPlayerInitials(rawName) {
  const parts = String(rawName || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '—';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}
