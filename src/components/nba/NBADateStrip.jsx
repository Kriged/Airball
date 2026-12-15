import { useRef, useEffect } from 'react';
import './NBADateStrip.css';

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
 * Compact UFCDateStrip-style horizontal date rail for NBA Games.
 * Displays a bounded sliding window [today - 7 days, today + 7 days] in the user's timezone.
 */
function NBADateStrip({
  dates = [],
  selectedDate,
  todayDate,
  timezoneAbbr = '',
  onSelectDate,
  onJumpToday,
  loading = false,
}) {
  const scrollerRef = useRef(null);
  const chipRefs = useRef(new Map());
  const hasAutoScrolledRef = useRef(false);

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
  }, [selectedDate, dates.length]);

  const scrollStrip = (direction) => {
    const el = scrollerRef.current;
    if (!el) return;
    const step = Math.max(180, Math.round(el.clientWidth * 0.65));
    if (typeof el.scrollBy === 'function') {
      el.scrollBy({ left: direction * step, behavior: 'smooth' });
    }
  };

  return (
    <div className="nba-date-strip-shell" role="region" aria-label="NBA Schedule Calendar" id="nba-date-strip">
      <div className="nba-date-strip-controls">
        <div className="nba-date-strip-brand">
          <span className="nba-date-strip-title">Game Calendar</span>
          {timezoneAbbr && <span className="nba-date-strip-tz">{timezoneAbbr}</span>}
          <span className="nba-date-strip-window">15-Day Window</span>
        </div>

        <div className="nba-date-strip-actions">
          {todayDate && (
            <button
              type="button"
              className={`nba-date-today-pill ${selectedDate === todayDate ? 'is-active' : ''}`}
              onClick={onJumpToday}
              title="Jump to today's NBA slate"
              id="nba-date-jump-today"
            >
              <span className="nba-date-today-dot" aria-hidden="true" />
              Today
            </button>
          )}
        </div>
      </div>

      <div className="nba-date-strip-row">
        <button
          type="button"
          className="nba-date-nav-btn"
          onClick={() => scrollStrip(-1)}
          aria-label="Scroll calendar left"
        >
          <ChevronLeftIcon />
        </button>

        <div className="nba-date-strip-track" ref={scrollerRef}>
          {loading && dates.length === 0 ? (
            <div className="nba-date-strip-skeletons" aria-hidden="true">
              {Array.from({ length: 10 }).map((_, idx) => (
                <span key={idx} className="nba-date-chip-skeleton" />
              ))}
            </div>
          ) : dates.length === 0 ? (
            <span className="nba-date-strip-empty">No NBA dates in range</span>
          ) : (
            dates.map((entry) => {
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
                    'nba-date-chip',
                    isSelected ? 'is-selected' : '',
                    isToday ? 'is-today' : '',
                    entry.isPast ? 'is-completed' : 'is-upcoming',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  onClick={() => onSelectDate(entry.date)}
                  aria-pressed={isSelected}
                  data-date={entry.date}
                  id={`nba-date-chip-${entry.date}`}
                  title={isToday ? `Today (${entry.date})` : entry.date}
                >
                  <span className="nba-date-chip-weekday">
                    {isToday ? 'Today' : entry.weekday}
                  </span>
                  <span className="nba-date-chip-day">{entry.shortLabel}</span>
                </button>
              );
            })
          )}
        </div>

        <button
          type="button"
          className="nba-date-nav-btn"
          onClick={() => scrollStrip(1)}
          aria-label="Scroll calendar right"
        >
          <ChevronRightIcon />
        </button>
      </div>
    </div>
  );
}

export default NBADateStrip;
