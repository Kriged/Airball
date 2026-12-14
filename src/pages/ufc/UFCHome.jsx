import { useState, useCallback, useMemo } from 'react';
import { cachedFetch } from '../../utils/cache';
import { useSportPolling } from '../../utils/polling';
import UFCDateStrip from '../../components/ufc/UFCDateStrip';
import UFCFightCard from '../../components/ufc/UFCFightCard';
import UFCMatchupModal from '../../components/ufc/UFCMatchupModal';
import './UFC.css';

function normalizeCalendarResponse(payload) {
  if (!payload) return { events: [], defaultEventId: null };
  if (Array.isArray(payload)) {
    const live = payload.find((e) => String(e?.status).toUpperCase() === 'LIVE');
    const upcoming = payload.find((e) => String(e?.status).toUpperCase() === 'UPCOMING');
    const fallback = payload[0];
    return {
      events: payload,
      defaultEventId: (live || upcoming || fallback)?.id ?? null,
    };
  }
  const events = Array.isArray(payload.events) ? payload.events : (Array.isArray(payload.data) ? payload.data : []);
  const live = events.find((e) => String(e?.status).toUpperCase() === 'LIVE');
  const upcoming = events.find((e) => String(e?.status).toUpperCase() === 'UPCOMING');
  const defaultEventId = payload.defaultEventId ?? (live || upcoming || events[events.length - 1] || events[0])?.id ?? null;
  return { events, defaultEventId };
}

function getEventTimestamp(ev) {
  const raw = ev?.isoDate || ev?.startTime || ev?.date;
  if (!raw) return 0;
  const t = new Date(raw).getTime();
  return Number.isNaN(t) ? 0 : t;
}

function UFCHome() {
  const [calendar, setCalendar] = useState({ events: [], defaultEventId: null });
  const [userSelectedId, setUserSelectedId] = useState(null);
  const [rangeFilter, setRangeFilter] = useState('all');
  const [selectedMatchup, setSelectedMatchup] = useState(null);
  const [referenceNow, setReferenceNow] = useState(() => Date.now());

  const fetchCalendar = useCallback(() => cachedFetch('/api/ufc/calendar'), []);

  const hasLiveEvent = useMemo(
    () => calendar.events.some((ev) => String(ev?.status || '').toUpperCase() === 'LIVE'),
    [calendar.events]
  );

  const { loading } = useSportPolling(fetchCalendar, {
    sport: 'ufc',
    isLive: hasLiveEvent,
    retryOnEmpty: true,
    onData: (raw) => {
      setReferenceNow(Date.now());
      setCalendar(normalizeCalendarResponse(raw));
    },
  });

  // Filter events for the "Past 6M" vs "All" toggle while keeping past 6M + future in "all"
  const visibleEvents = useMemo(() => {
    const list = calendar.events || [];
    if (rangeFilter !== 'past6m') return list;
    const sixMonthsAgo = referenceNow - 183 * 24 * 60 * 60 * 1000;
    return list.filter((ev) => {
      const ts = getEventTimestamp(ev);
      if (!ts) return true;
      return ts >= sixMonthsAgo && ts <= referenceNow + 24 * 60 * 60 * 1000;
    });
  }, [calendar.events, rangeFilter, referenceNow]);

  const activeEventId = useMemo(() => {
    if (userSelectedId && visibleEvents.some((e) => String(e.id) === String(userSelectedId))) {
      return String(userSelectedId);
    }
    if (calendar.defaultEventId && visibleEvents.some((e) => String(e.id) === String(calendar.defaultEventId))) {
      return String(calendar.defaultEventId);
    }
    return visibleEvents[0] ? String(visibleEvents[0].id) : null;
  }, [userSelectedId, calendar.defaultEventId, visibleEvents]);

  const activeEvent = useMemo(
    () => visibleEvents.find((e) => String(e.id) === String(activeEventId)) || null,
    [visibleEvents, activeEventId]
  );

  const handleSelectEvent = (eventId) => {
    setUserSelectedId(String(eventId));
    setSelectedMatchup(null);
  };

  const handleJumpNextFight = () => {
    if (rangeFilter !== 'all') {
      setRangeFilter('all');
    }
    if (calendar.defaultEventId) {
      setUserSelectedId(String(calendar.defaultEventId));
    }
    setSelectedMatchup(null);
  };

  const handleSelectBout = (bout, event) => {
    setSelectedMatchup({ bout, event });
  };

  return (
    <main className="page-layout ufc-center-page">
      <div className="container ufc-center-container">
        <UFCDateStrip
          events={visibleEvents}
          selectedEventId={activeEventId}
          defaultEventId={calendar.defaultEventId}
          rangeFilter={rangeFilter}
          onRangeFilterChange={(next) => {
            setRangeFilter(next);
            setSelectedMatchup(null);
          }}
          onSelectEvent={handleSelectEvent}
          onJumpNextFight={handleJumpNextFight}
          loading={loading}
        />

        <UFCFightCard
          event={activeEvent}
          loading={loading}
          onSelectBout={handleSelectBout}
        />
      </div>

      {selectedMatchup && (
        <UFCMatchupModal
          bout={selectedMatchup.bout}
          event={selectedMatchup.event}
          onClose={() => setSelectedMatchup(null)}
        />
      )}
    </main>
  );
}

export default UFCHome;
