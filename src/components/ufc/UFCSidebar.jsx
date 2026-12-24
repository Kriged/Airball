import { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { cachedFetch, peekCachedFetch } from '../../utils/cache';

function formatSidebarDate(ev) {
  const raw = ev?.isoDate || ev?.startTime || ev?.date;
  if (!raw) return 'TBA';
  if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
    const [y, m, d] = raw.trim().split('-').map(Number);
    return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
      .format(new Date(Date.UTC(y, m - 1, d, 12, 0, 0)));
  }
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime())) return String(ev?.date || 'TBA').slice(0, 6);
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(dt);
}

/**
 * Right-rail Fight Center sidebar matching NBA/NFL/Football MiniStandings + TopPerformers rhythm.
 */
function UFCSidebar({ events = [], activeEventId, onSelectEvent }) {
  const [rankings, setRankings] = useState(() => peekCachedFetch('/api/ufc/rankings') || null);

  useEffect(() => {
    let cancelled = false;
    cachedFetch('/api/ufc/rankings')
      .then((d) => {
        if (!cancelled && d && typeof d === 'object') setRankings(d);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const upcomingEvents = useMemo(() => {
    const list = Array.isArray(events) ? events : [];
    const liveOrUpcoming = list.filter((e) => {
      const s = String(e?.status || '').toUpperCase();
      return s === 'LIVE' || s === 'UPCOMING';
    });
    const source = liveOrUpcoming.length > 0 ? liveOrUpcoming : list.slice(-5).reverse();
    return source.slice(0, 5);
  }, [events]);

  const p4pTop5 = useMemo(() => {
    const list = rankings?.["Men's Pound for Pound"];
    if (!Array.isArray(list)) return [];
    return [...list].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99)).slice(0, 5);
  }, [rankings]);

  return (
    <aside className="match-center-right ufc-sidebar" aria-label="Fight Center sidebar">
      {/* P4P Rankings Snapshot (matches MiniStandings / FootballMiniTable) */}
      <div className="glass-panel ufc-sidebar-card">
        <div className="ufc-sidebar-head">
          <div>
            <h3 className="ufc-sidebar-title">Pound-for-Pound</h3>
            <span className="ufc-sidebar-sub">Top 5 Rankings</span>
          </div>
          <Link to="/ufc/rankings" className="ufc-sidebar-link">
            Full Table
          </Link>
        </div>

        {p4pTop5.length > 0 ? (
          <div className="ufc-sidebar-list">
            {p4pTop5.map((f, idx) => (
              <Link
                key={f.fighterId || f.name || idx}
                to={f.fighterId ? `/ufc/compare?f1=${f.fighterId}` : '/ufc/rankings'}
                className="ufc-sidebar-row"
              >
                <span className={`ufc-sidebar-rank ${idx === 0 ? 'is-top' : ''}`}>
                  {f.rank ?? idx + 1}
                </span>
                <div className="ufc-sidebar-row-main">
                  <span className="ufc-sidebar-row-name">{f.name}</span>
                  {f.record && <span className="ufc-sidebar-row-meta">{f.record}</span>}
                </div>
                {f.isChampion && <span className="ufc-sidebar-champ-dot" title="Champion" aria-label="Champion">C</span>}
              </Link>
            ))}
          </div>
        ) : (
          <div className="ufc-sidebar-empty">
            Official rankings snapshot loads here.
          </div>
        )}
      </div>

      {/* Upcoming Fight Nights (matches TopPerformers quick jump list) */}
      <div className="glass-panel ufc-sidebar-card">
        <div className="ufc-sidebar-head">
          <div>
            <h3 className="ufc-sidebar-title">Fight Schedule</h3>
            <span className="ufc-sidebar-sub">Upcoming Cards</span>
          </div>
          <Link to="/ufc/compare" className="ufc-sidebar-link">
            Compare
          </Link>
        </div>

        {upcomingEvents.length > 0 ? (
          <div className="ufc-sidebar-list">
            {upcomingEvents.map((ev) => {
              const idStr = String(ev.id);
              const isSelected = String(activeEventId) === idStr;
              const isLive = String(ev.status || '').toUpperCase() === 'LIVE';
              return (
                <button
                  key={idStr}
                  type="button"
                  className={`ufc-sidebar-row is-btn ${isSelected ? 'is-active' : ''}`}
                  onClick={() => onSelectEvent?.(idStr)}
                >
                  <span className={`ufc-sidebar-date ${isLive ? 'is-live' : ''}`}>
                    {isLive ? 'LIVE' : formatSidebarDate(ev)}
                  </span>
                  <div className="ufc-sidebar-row-main">
                    <span className="ufc-sidebar-row-name">{ev.shortName || ev.name || 'UFC Event'}</span>
                    {ev.venue && <span className="ufc-sidebar-row-meta">{ev.venue}</span>}
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="ufc-sidebar-empty">
            No scheduled events in range.
          </div>
        )}
      </div>
    </aside>
  );
}

export default UFCSidebar;
