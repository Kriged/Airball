import { useRef, useEffect } from 'react';

function formatShortDayMonth(event) {
  const raw = event?.isoDate || event?.startTime || event?.date;
  if (!raw) return 'TBA';

  // Parse YYYY-MM-DD safely without timezone day-shift when no time component
  let d;
  if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
    const [y, m, day] = raw.trim().split('-').map(Number);
    d = new Date(Date.UTC(y, m - 1, day, 12, 0, 0));
    return new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    }).format(d);
  }

  d = new Date(raw);
  if (Number.isNaN(d.getTime())) {
    return String(event?.date || 'TBA').slice(0, 6);
  }

  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
  }).format(d);
}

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
 * Compact single-row fight-night calendar strip.
 * Shows short day+month chips (no year) from 6 months back through all announced future events.
 */
function UFCDateStrip({
  events = [],
  selectedEventId,
  defaultEventId,
  rangeFilter = 'all',
  onRangeFilterChange,
  onSelectEvent,
  onJumpNextFight,
  loading = false,
}) {
  const scrollerRef = useRef(null);
  const chipRefs = useRef(new Map());
  const hasAutoScrolledRef = useRef(false);

  // Auto-scroll active chip into view when selectedEventId changes or events load
  useEffect(() => {
    if (!selectedEventId) return;
    const chipEl = chipRefs.current.get(String(selectedEventId));
    if (chipEl && typeof chipEl.scrollIntoView === 'function') {
      chipEl.scrollIntoView({
        behavior: hasAutoScrolledRef.current ? 'smooth' : 'auto',
        inline: 'center',
        block: 'nearest',
      });
      hasAutoScrolledRef.current = true;
    }
  }, [selectedEventId, events.length, rangeFilter]);

  const scrollStrip = (direction) => {
    const el = scrollerRef.current;
    if (!el) return;
    const step = Math.max(180, Math.round(el.clientWidth * 0.65));
    el.scrollBy({ left: direction * step, behavior: 'smooth' });
  };

  return (
    <div className="ufc-family-top" role="region" aria-label="UFC Event Calendar">
      {/* Sub-Nav Bar — matches NBA/NFL court-subnav */}
      <nav className="court-subnav ufc-subnav" aria-label="UFC calendar controls">
        <div className="container court-subnav-inner">
          <div className="date-carousel" role="group" aria-label="Calendar range">
            {onRangeFilterChange && (
              <>
                <button
                  type="button"
                  className={`date-btn ${rangeFilter === 'all' ? 'active' : ''}`}
                  onClick={() => onRangeFilterChange('all')}
                >
                  <span>All Events</span>
                </button>
                <button
                  type="button"
                  className={`date-btn ${rangeFilter === 'past6m' ? 'active' : ''}`}
                  onClick={() => onRangeFilterChange('past6m')}
                >
                  <span>Past 6M</span>
                </button>
              </>
            )}
          </div>

          <div className="filter-pills">
            {defaultEventId && (
              <button
                type="button"
                className="ufc-center-next-pill"
                onClick={onJumpNextFight}
                title="Jump to next or live UFC event"
              >
                <span className="ufc-center-next-dot" aria-hidden="true" />
                Next Fight
              </button>
            )}
          </div>
        </div>
      </nav>

      {/* Scoreboard Calendar Carousel Bar — matches NBA/NFL scoreboard-bar */}
      <section className="scoreboard-bar ufc-scoreboard-bar">
        <div className="container">
          <div className="scoreboard-bar-header">
            <span className="ufc-scoreboard-label">
              UFC • Fight Calendar
            </span>
            <span className="ufc-scoreboard-hint">
              Select a date to inspect Fight Card &amp; Tale of the Tape
            </span>
          </div>

          <div className="ufc-center-strip-row">
            <button
              type="button"
              className="ufc-center-nav-btn"
              onClick={() => scrollStrip(-1)}
              aria-label="Scroll calendar left"
            >
              <ChevronLeftIcon />
            </button>

            <div className="ufc-center-strip-track" ref={scrollerRef}>
              {loading && events.length === 0 ? (
                <div className="ufc-center-strip-skeletons" aria-hidden="true">
                  {Array.from({ length: 10 }).map((_, idx) => (
                    <span key={idx} className="ufc-center-chip-skeleton" />
                  ))}
                </div>
              ) : events.length === 0 ? (
                <span className="ufc-center-strip-empty">No UFC dates in range</span>
              ) : (
                events.map((ev) => {
                  const idStr = String(ev.id);
                  const isSelected = String(selectedEventId) === idStr;
                  const status = String(ev.status || '').toUpperCase();
                  const isLive = status === 'LIVE';
                  const isCompleted = status === 'COMPLETED';
                  const label = formatShortDayMonth(ev);

                  return (
                    <button
                      key={idStr}
                      ref={(node) => {
                        if (node) chipRefs.current.set(idStr, node);
                        else chipRefs.current.delete(idStr);
                      }}
                      type="button"
                      className={[
                        'ufc-center-date-chip',
                        isSelected ? 'is-selected' : '',
                        isLive ? 'is-live' : '',
                        isCompleted ? 'is-completed' : 'is-upcoming',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      onClick={() => onSelectEvent(idStr)}
                      aria-pressed={isSelected}
                      title={`${ev.name || 'UFC Event'} (${label})`}
                    >
                      {isLive && <span className="ufc-center-chip-live-dot" aria-hidden="true" />}
                      <span>{label}</span>
                    </button>
                  );
                })
              )}
            </div>

            <button
              type="button"
              className="ufc-center-nav-btn"
              onClick={() => scrollStrip(1)}
              aria-label="Scroll calendar right"
            >
              <ChevronRightIcon />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}

export default UFCDateStrip;
