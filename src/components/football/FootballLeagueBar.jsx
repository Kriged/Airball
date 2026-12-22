/**
 * Reusable league pill switcher button bar.
 * Meets 44px minimum touch target height via `.fb-league-btn`.
 */
function FootballLeagueBar({
  leagues = [],
  activeLeague,
  onSelect,
  idPrefix = 'fb-league',
  ariaLabel = 'Select football league',
  className = '',
}) {
  if (!Array.isArray(leagues) || leagues.length === 0) return null;

  return (
    <div
      className={`fb-league-bar ${className}`.trim()}
      role="tablist"
      aria-label={ariaLabel}
    >
      {leagues.map((league) => {
        if (!league || !league.slug) return null;
        const isActive = league.slug === activeLeague;
        const displayLabel = league.label || league.shortName || league.name || league.slug.toUpperCase();
        const badgeText = league.abbr || league.shortName || league.slug.toUpperCase();

        return (
          <button
            key={league.slug}
            type="button"
            role="tab"
            id={`${idPrefix}-${league.slug}`}
            aria-selected={isActive}
            className={`fb-league-btn ${isActive ? 'is-active' : ''}`}
            style={league.color ? { '--fb-league-color': league.color } : undefined}
            onClick={() => onSelect?.(league.slug)}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
              <span className="fb-league-btn-dot" aria-hidden="true" />
              <span>{displayLabel}</span>
            </span>
            <span className="fb-league-btn-abbr">{badgeText}</span>
          </button>
        );
      })}
    </div>
  );
}

export default FootballLeagueBar;
