import { useRef, useEffect } from 'react';

function ChevronLeftIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="15 18 9 12 15 6" />
    </svg>
  );
}

function ChevronRightIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="9 18 15 12 9 6" />
    </svg>
  );
}

/**
 * Horizontal football matchday calendar rail matching NFLDateStrip.
 */
function FootballDateStrip({
  dates = [],
  selectedDate,
  todayDate,
  nextMatchdayDate,
  nextGameDate,
  timezoneAbbr = '',
  onSelectDate,
  onJumpToday,
  loading = false,
}) {
  const scrollerRef = useRef(null);
  const chipRefs = useRef(new Map());
  const hasAutoScrolledRef = useRef(false);

  const visibleDates = (Array.isArray(dates) ? dates : []).filter(
    (d) =>
      d &&
      d.date &&
      d.hasGames !== false &&
      ((d.matchCount === undefined && d.gameCount === undefined) ||
        (d.matchCount ?? d.gameCount) > 0)
  );

  useEffect(() => {
    if (!selectedDate) return;
    const chipEl = chipRefs.current.get(String(selectedDate));
    if (chipEl && typeof chipEl.scrollIntoView === 'function') {
      chipEl.scrollIntoView({
        behavior: hasAutoScrolledRef.current ? 'smooth' : 'auto',
        inline: 'center',
        block: 'nearest',
      });
      hasAutoScrolledRef.current = true;
    }
  }, [selectedDate, visibleDates.length]);

  const scrollStrip = (direction) => {
    const el = scrollerRef.current;
    if (!el) return;
    const step = Math.max(180, Math.round(el.clientWidth * 0.65));
    if (typeof el.scrollBy === 'function') {
      el.scrollBy({ left: direction * step, behavior: 'smooth' });
    }
  };

  const hasTodayGames = Boolean(todayDate && visibleDates.some((d) => d.date === todayDate));
  const effectiveNextDate = nextMatchdayDate ?? nextGameDate;
  const resolvedNextDate =
    effectiveNextDate && visibleDates.some((d) => d.date === effectiveNextDate)
      ? effectiveNextDate
      : (visibleDates.find((d) => todayDate && d.date >= todayDate)?.date || null);
  const jumpTargetDate = hasTodayGames ? todayDate : resolvedNextDate;
  const jumpLabel = hasTodayGames ? 'Today' : 'Next Matchday';

  return (
    <div className="fb-date-strip-shell" role="region" aria-label="Football Matchday Calendar" id="fb-date-strip">
      <div className="fb-date-strip-controls">
        <div className="fb-date-strip-brand">
          <span className="fb-date-strip-title">Matchday Calendar</span>
          {timezoneAbbr && <span className="fb-date-strip-tz">{timezoneAbbr}</span>}
          <span className="fb-date-strip-window">
            {visibleDates.length > 0
              ? `${visibleDates.length} Matchday${visibleDates.length === 1 ? '' : 's'}`
              : 'Matchdays'}
          </span>
        </div>

        {jumpTargetDate && (
          <button
            type="button"
            className={`fb-date-today-pill ${selectedDate === jumpTargetDate ? 'is-active' : ''}`}
            onClick={() => (onJumpToday ? onJumpToday(jumpTargetDate) : onSelectDate?.(jumpTargetDate))}
            title={hasTodayGames ? "Jump to today's fixtures" : 'Jump to next matchday'}
            id="fb-date-jump-today"
          >
            <span className="fb-date-today-dot" aria-hidden="true" />
            {jumpLabel}
          </button>
        )}
      </div>

      <div className="fb-date-strip-row">
        <button
          type="button"
          className="fb-date-nav-btn"
          onClick={() => scrollStrip(-1)}
          aria-label="Scroll calendar left"
        >
          <ChevronLeftIcon />
        </button>

        <div className="fb-date-strip-track" ref={scrollerRef}>
          {loading && visibleDates.length === 0 ? (
            <div className="fb-date-strip-skeletons" aria-hidden="true">
              {Array.from({ length: 8 }).map((_, idx) => (
                <span key={idx} className="fb-date-chip-skeleton" />
              ))}
            </div>
          ) : visibleDates.length === 0 ? (
            <span className="fb-date-strip-empty">No fixtures scheduled in this range</span>
          ) : (
            visibleDates.map((entry) => {
              const isSelected = selectedDate === entry.date;
              const isToday = entry.isToday || entry.date === todayDate;
              const count = entry.matchCount ?? entry.gameCount ?? entry.count;

              return (
                <button
                  key={entry.date}
                  ref={(node) => {
                    if (node) chipRefs.current.set(entry.date, node);
                    else chipRefs.current.delete(entry.date);
                  }}
                  type="button"
                  className={[
                    'fb-date-chip',
                    isSelected ? 'is-selected' : '',
                    isToday ? 'is-today' : '',
                    entry.isPast && !isToday ? 'is-past' : '',
                    entry.isUpcoming && !isToday ? 'is-upcoming' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  onClick={() => onSelectDate?.(entry.date)}
                  aria-pressed={isSelected}
                  data-date={entry.date}
                  id={`fb-date-chip-${entry.date}`}
                  title={isToday ? `Today (${entry.date})` : entry.date}
                >
                  <span className="fb-date-chip-weekday">
                    {isToday ? 'Today' : entry.weekday}
                  </span>
                  <span className="fb-date-chip-day">{entry.shortLabel}</span>
                  {entry.matchdayLabel ? (
                    <span className="fb-date-chip-count">{entry.matchdayLabel}</span>
                  ) : typeof count === 'number' && count > 0 ? (
                    <span className="fb-date-chip-count">{count} {count === 1 ? 'match' : 'matches'}</span>
                  ) : null}
                </button>
              );
            })
          )}
        </div>

        <button
          type="button"
          className="fb-date-nav-btn"
          onClick={() => scrollStrip(1)}
          aria-label="Scroll calendar right"
        >
          <ChevronRightIcon />
        </button>
      </div>
    </div>
  );
}

export default FootballDateStrip;
