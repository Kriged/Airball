import { useRef, useEffect } from 'react';
import './NFLDateStrip.css';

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
 * Compact UFCDateStrip-style horizontal date rail for NFL Games.
 * Strictly renders only dates that have at least one NFL game in the user's timezone.
 */
function NFLDateStrip({
  dates = [],
  selectedDate,
  todayDate,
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
    (d) => d && d.date && d.hasGames !== false && (d.gameCount === undefined || d.gameCount > 0)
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
  const resolvedNextGameDate =
    nextGameDate && visibleDates.some((d) => d.date === nextGameDate)
      ? nextGameDate
      : (visibleDates.find((d) => todayDate && d.date >= todayDate)?.date || null);
  const jumpTargetDate = hasTodayGames ? todayDate : resolvedNextGameDate;
  const jumpLabel = hasTodayGames ? 'Today' : 'Next Game Day';

  return (
    <div className="nfl-date-strip-shell" role="region" aria-label="NFL Schedule Calendar" id="nfl-date-strip">
      <div className="nfl-date-strip-controls">
        <div className="nfl-date-strip-brand">
          <span className="nfl-date-strip-title">Game Calendar</span>
          {timezoneAbbr && <span className="nfl-date-strip-tz">{timezoneAbbr}</span>}
          <span className="nfl-date-strip-window">
            {visibleDates.length > 0 ? `${visibleDates.length} Game Day${visibleDates.length === 1 ? '' : 's'}` : 'Game Days'}
          </span>
        </div>

        <div className="nfl-date-strip-actions">
          {jumpTargetDate && (
            <button
              type="button"
              className={`nfl-date-today-pill ${selectedDate === jumpTargetDate ? 'is-active' : ''}`}
              onClick={() => (onJumpToday ? onJumpToday(jumpTargetDate) : onSelectDate(jumpTargetDate))}
              title={hasTodayGames ? "Jump to today's NFL slate" : 'Jump to next NFL game day'}
              id="nfl-date-jump-today"
            >
              <span className="nfl-date-today-dot" aria-hidden="true" />
              {jumpLabel}
            </button>
          )}
        </div>
      </div>

      <div className="nfl-date-strip-row">
        <button
          type="button"
          className="nfl-date-nav-btn"
          onClick={() => scrollStrip(-1)}
          aria-label="Scroll calendar left"
        >
          <ChevronLeftIcon />
        </button>

        <div className="nfl-date-strip-track" ref={scrollerRef}>
          {loading && visibleDates.length === 0 ? (
            <div className="nfl-date-strip-skeletons" aria-hidden="true">
              {Array.from({ length: 10 }).map((_, idx) => (
                <span key={idx} className="nfl-date-chip-skeleton" />
              ))}
            </div>
          ) : visibleDates.length === 0 ? (
            <span className="nfl-date-strip-empty">No NFL dates in range</span>
          ) : (
            visibleDates.map((entry) => {
              const isSelected = selectedDate === entry.date;
              const isToday = entry.isToday || entry.date === todayDate;

              return (
                <button
                  key={entry.date}
                  ref={(node) => {
                    if (node) chipRefs.current.set(entry.date, node);
                    else chipRefs.current.delete(entry.date);
                  }}
                  type="button"
                  className={[
                    'nfl-date-chip',
                    isSelected ? 'is-selected' : '',
                    isToday ? 'is-today' : '',
                    entry.isPast ? 'is-completed' : 'is-upcoming',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  onClick={() => onSelectDate(entry.date)}
                  aria-pressed={isSelected}
                  data-date={entry.date}
                  id={`nfl-date-chip-${entry.date}`}
                  title={isToday ? `Today (${entry.date})` : entry.date}
                >
                  <span className="nfl-date-chip-weekday">
                    {isToday ? 'Today' : entry.weekday}
                  </span>
                  <span className="nfl-date-chip-day">{entry.shortLabel}</span>
                </button>
              );
            })
          )}
        </div>

        <button
          type="button"
          className="nfl-date-nav-btn"
          onClick={() => scrollStrip(1)}
          aria-label="Scroll calendar right"
        >
          <ChevronRightIcon />
        </button>
      </div>
    </div>
  );
}

export default NFLDateStrip;
