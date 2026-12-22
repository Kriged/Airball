function EventIcon({ type }) {
  const t = String(type || '').toLowerCase();

  if (t.includes('yellow')) {
    return <span className="fb-card-rect is-yellow" aria-label="Yellow card" />;
  }
  if (t.includes('red')) {
    return <span className="fb-card-rect is-red" aria-label="Red card" />;
  }
  if (t.includes('sub')) {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#b0e4cc" strokeWidth="2.2" aria-label="Substitution">
        <polyline points="17 1 21 5 17 9" />
        <path d="M3 11V9a4 4 0 0 1 4-4h14" />
        <polyline points="7 23 3 19 7 15" />
        <path d="M21 13v2a4 4 0 0 1-4 4H3" />
      </svg>
    );
  }
  if (t.includes('goal') || t.includes('pen')) {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={t.includes('own') ? '#ff453a' : '#b0e4cc'} strokeWidth="2.2" aria-label="Goal">
        <circle cx="12" cy="12" r="9" />
        <polygon points="12 7 15.5 9.8 14.2 14 9.8 14 8.5 9.8" />
      </svg>
    );
  }

  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#a3a3a3" strokeWidth="2.2" aria-label="Match event">
      <circle cx="12" cy="12" r="4" />
    </svg>
  );
}

function formatEventMinute(ev) {
  const min = ev?.minute ?? ev?.min;
  if (min === undefined || min === null || min === '') return '—';
  const added = ev?.addedTime ? `+${ev.addedTime}` : '';
  const str = String(min);
  if (str.endsWith("'")) return str;
  return `${str}${added}'`;
}

/**
 * Football match event timeline (goals, assists, cards, substitutions).
 */
function FootballEventsTimeline({ game, events, loading = false }) {
  const isUpcoming = String(game?.status || '').toUpperCase() === 'UPCOMING';
  const rawEvents = Array.isArray(events)
    ? events
    : Array.isArray(game?.events)
      ? game.events
      : Array.isArray(game?.timeline)
        ? game.timeline
        : [];

  const sortedEvents = [...rawEvents].sort((a, b) => {
    const aMin = Number(a?.minute ?? a?.min ?? 0) + Number(a?.addedTime ?? 0) * 0.01;
    const bMin = Number(b?.minute ?? b?.min ?? 0) + Number(b?.addedTime ?? 0) * 0.01;
    return bMin - aMin;
  });

  return (
    <section className="fb-card fb-card-padded" aria-label="Match events timeline">
      <div className="fb-card-header">
        <h3 className="fb-card-title">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
            <circle cx="12" cy="12" r="10" />
            <polyline points="12 6 12 12 16 14" />
          </svg>
          <span>Match Events</span>
        </h3>
        <span className={`fb-card-sublabel ${String(game?.status || '').toUpperCase() === 'LIVE' ? 'is-live' : ''}`}>
          {isUpcoming ? 'PRE-MATCH' : `${sortedEvents.length} EVENT${sortedEvents.length === 1 ? '' : 'S'}`}
        </span>
      </div>

      {isUpcoming ? (
        <div className="fb-empty-state">
          <h3>Awaiting Kick-Off</h3>
          <p>Goals, assists, cards, and substitutions will stream here live once the match starts.</p>
        </div>
      ) : loading && sortedEvents.length === 0 ? (
        <div className="fb-timeline" aria-hidden="true">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div key={idx} className="fb-skeleton-block" style={{ height: 54 }} />
          ))}
        </div>
      ) : sortedEvents.length === 0 ? (
        <div className="fb-empty-state">
          <h3>No Events Recorded Yet</h3>
          <p>Key match moments will appear chronologically as they happen.</p>
        </div>
      ) : (
        <div className="fb-timeline">
          {sortedEvents.map((ev, idx) => {
            const typeLower = String(ev?.type || '').toLowerCase();
            const isGoal = typeLower.includes('goal') || typeLower === 'penalty';
            const playerName = ev?.player || ev?.playerName || ev?.scorer || 'Match Event';
            const teamLabel = ev?.teamAbbr || ev?.team || ev?.teamSide || '';
            const runningScore =
              ev?.score ||
              (ev?.scoreHome !== undefined && ev?.scoreAway !== undefined
                ? `${ev.scoreHome} - ${ev.scoreAway}`
                : ev?.homeScore !== undefined && ev?.awayScore !== undefined
                  ? `${ev.homeScore} - ${ev.awayScore}`
                  : null);

            const descParts = [];
            if (ev?.description || ev?.detail) {
              descParts.push(ev.description || ev.detail);
            } else if (ev?.assist) {
              descParts.push(`Assist: ${ev.assist}`);
            } else if (typeLower.includes('sub') && (ev?.playerIn || ev?.playerOut)) {
              descParts.push(`${ev.playerIn || 'Sub'} on for ${ev.playerOut || 'Player'}`);
            } else if (typeLower.includes('yellow')) {
              descParts.push('Yellow card');
            } else if (typeLower.includes('red')) {
              descParts.push('Red card');
            } else if (isGoal) {
              descParts.push(typeLower.includes('own') ? 'Own goal' : typeLower.includes('pen') ? 'Penalty goal' : 'Goal');
            }

            return (
              <div
                key={ev?.id ?? `ev-${idx}-${ev?.minute ?? '0'}`}
                className={`fb-event-row ${isGoal ? 'is-goal' : ''}`}
              >
                <span className="fb-event-min">{formatEventMinute(ev)}</span>
                <span className="fb-event-icon">
                  <EventIcon type={ev?.type} />
                </span>
                <div className="fb-event-body">
                  <div className="fb-event-player">
                    <span>{playerName}</span>
                    {teamLabel && <span className="fb-event-team-pill">{teamLabel}</span>}
                  </div>
                  {descParts.length > 0 && (
                    <div className="fb-event-desc">{descParts.join(' · ')}</div>
                  )}
                </div>
                {runningScore && isGoal && (
                  <span className="fb-event-score">{runningScore}</span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

export default FootballEventsTimeline;
