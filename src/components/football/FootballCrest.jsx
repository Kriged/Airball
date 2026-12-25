import { useState } from 'react';
import { optimizeLogoUrl } from '../../utils/useTeamLogos';

/**
 * Clean football club crest badge showing a 3-letter abbreviation with
 * a subtle club-color border/accent bar. Accepts an optional `logo` prop
 * for future API crest swap-in and falls back cleanly to typography.
 */
function FootballCrest({
  abbr = '—',
  name = '',
  color = '',
  logo = '',
  size = 'md',
  className = '',
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const safeSize = size === 'sm' || size === 'lg' ? size : 'md';
  const normalizedAbbr = String(abbr || name || 'FC')
    .replace(/[^A-Za-z0-9]/g, '')
    .slice(0, 3)
    .toUpperCase();

  const accentStyle = color
    ? {
        borderColor: `${color}88`,
        '--fb-crest-accent': color,
      }
    : undefined;

  const optimizedLogo = logo ? optimizeLogoUrl(logo, safeSize === 'lg' ? 128 : 96) : '';
  const showLogo = Boolean(optimizedLogo) && !imgFailed;

  return (
    <span
      className={`fb-crest fb-crest--${safeSize} ${className}`.trim()}
      style={accentStyle}
      title={name || normalizedAbbr}
      aria-label={name || normalizedAbbr}
    >
      {showLogo ? (
        <img
          src={optimizedLogo}
          alt={name || normalizedAbbr}
          className="fb-crest-img"
          loading="lazy"
          decoding="async"
          onError={() => setImgFailed(true)}
        />
      ) : (
        <span className="fb-crest-abbr">{normalizedAbbr}</span>
      )}
    </span>
  );
}

export default FootballCrest;
