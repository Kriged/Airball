import { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import { cachedFetch, peekCachedFetch, UPCOMING_TTL_MS } from '../../utils/cache';
import { useSportPolling } from '../../utils/polling';
import UFCDateStrip from '../../components/ufc/UFCDateStrip';
import UFCFightCard from '../../components/ufc/UFCFightCard';
import UFCMatchupModal from '../../components/ufc/UFCMatchupModal';
import UFCSidebar from '../../components/ufc/UFCSidebar';
import '../nba/Home.css';
import './UFC.css';

const CALENDAR_URL = '/api/ufc/calendar';

function buildMatchupUrl(bout) {
  const f1 = bout?.fighter1 || {};
  const f2 = bout?.fighter2 || {};
  const params = new URLSearchParams();
  if (f1.id) params.set('f1_id', f1.id);
  if (f1.name) params.set('f1_name', f1.name);
  if (f2.id) params.set('f2_id', f2.id);
  if (f2.name) params.set('f2_name', f2.name);
  return `/api/ufc/matchup?${params.toString()}`;
}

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
  const [calendar, setCalendar] = useState(() => {
    const cached = peekCachedFetch(CALENDAR_URL);
    return cached ? normalizeCalendarResponse(cached) : { events: [], defaultEventId: null };
  });
  const [userSelectedId, setUserSelectedId] = useState(null);
  const [rangeFilter, setRangeFilter] = useState('all');
  const [selectedMatchup, setSelectedMatchup] = useState(null);
  const [referenceNow, setReferenceNow] = useState(() => Date.now());
  const prefetchedMatchupsRef = useRef(new Set());
  const hasLiveEventRef = useRef(false);
  const hasPolledOnceRef = useRef(false);

  const hasLiveEvent = useMemo(
    () => calendar.events.some((ev) => String(ev?.status || '').toUpperCase() === 'LIVE'),
    [calendar.events]
  );
  useEffect(() => {
    hasLiveEventRef.current = hasLiveEvent;
  }, [hasLiveEvent]);

  const fetchCalendar = useCallback(() => {
    const isLive = hasLiveEventRef.current;
    return cachedFetch(CALENDAR_URL, {
      ttlMs: isLive ? 8_000 : UPCOMING_TTL_MS,
      force: hasPolledOnceRef.current && isLive,
      swr: !isLive,
      onRevalidate: (fresh) => {
        setReferenceNow(Date.now());
        setCalendar(normalizeCalendarResponse(fresh));
      },
    });
  }, []);

  const { loading } = useSportPolling(fetchCalendar, {
    sport: 'ufc',
    isLive: hasLiveEvent,
    retryOnEmpty: true,
    onData: (raw) => {
      hasPolledOnceRef.current = true;
      setReferenceNow(Date.now());
      setCalendar(normalizeCalendarResponse(raw));
    },
  });

  const handlePrefetchBout = useCallback((bout) => {
    if (!bout) return;
    const url = buildMatchupUrl(bout);
    if (prefetchedMatchupsRef.current.has(url)) return;
    prefetchedMatchupsRef.current.add(url);
    cachedFetch(url).catch(() => {
      prefetchedMatchupsRef.current.delete(url);
    });
  }, []);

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
    <main className="home-page ufc-center-page">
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

      <section className="match-center-main container">
        <div className="match-center-grid">
          <div className="match-center-left">
            <UFCFightCard
              event={activeEvent}
              loading={loading && !activeEvent}
              onSelectBout={handleSelectBout}
              onPrefetchBout={handlePrefetchBout}
            />
          </div>

          <UFCSidebar
            events={calendar.events}
            activeEventId={activeEventId}
            onSelectEvent={handleSelectEvent}
          />
        </div>
      </section>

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
