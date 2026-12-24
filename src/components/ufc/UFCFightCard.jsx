import { useState } from 'react';
import { useTimezone } from '../../context/useTimezone';
import { useFighterPhoto } from '../../utils/useFighterPhoto';
import { RatingBadge } from '../../features/ratings';

function MapPinIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
      <circle cx="12" cy="10" r="3" />
    </svg>
  );
}

function ClockIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

function CompareIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="18" y1="20" x2="18" y2="10" />
      <line x1="12" y1="20" x2="12" y2="4" />
      <line x1="6" y1="20" x2="6" y2="14" />
    </svg>
  );
}

function FighterSilhouetteIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  );
}

function FighterAvatar({ fighter, corner, isWinner }) {
  const name = fighter?.name || 'TBA';
  const fetchedPhoto = useFighterPhoto(fighter?.photoUrl ? '' : name);
  const src = fighter?.photoUrl || fetchedPhoto;
  const [imgFailed, setImgFailed] = useState(false);

  const cornerClass = corner === 'red' ? 'corner-red' : 'corner-blue';

  if (src && !imgFailed) {
    return (
      <img
        src={src}
        alt={name}
        className={`ufc-center-avatar ${cornerClass} ${isWinner ? 'is-winner' : ''}`}
        loading="lazy"
        onError={() => setImgFailed(true)}
      />
    );
  }

  return (
    <div className={`ufc-center-avatar-fallback ${cornerClass} ${isWinner ? 'is-winner' : ''}`} aria-hidden="true">
      <FighterSilhouetteIcon />
    </div>
  );
}

function buildBoutFighterRatingData(fighter) {
  if (!fighter || typeof fighter !== 'object') return null;
  const nested = fighter.ratingData && typeof fighter.ratingData === 'object' ? fighter.ratingData : null;
  const rating = nested
    ? (nested.cirRating ?? nested.rating ?? null)
    : (fighter.cirRating ?? fighter.rating ?? null);
  if (rating == null && !nested) return null;
  const source = nested || fighter;
  return {
    ...source,
    rating,
    delta: source.delta ?? source.ratingDelta ?? null,
    has_participated: source.has_participated ?? source.hasParticipated ?? true,
  };
}

function BoutRow({ bout, isMainEvent, eventStatus, onSelectBout, onPrefetchBout }) {
  const { formatBout } = useTimezone();
  const f1 = bout?.fighter1 || {};
  const f2 = bout?.fighter2 || {};
  const f1RatingData = buildBoutFighterRatingData(f1);
  const f2RatingData = buildBoutFighterRatingData(f2);
  const f1Win = Boolean(f1.winner);
  const f2Win = Boolean(f2.winner);
  const resultText = String(bout?.result || '');
  const isDrawOrNc = !f1Win && !f2Win && (
    resultText.toLowerCase().includes('draw') ||
    resultText.toLowerCase().includes('no contest')
  );
  const isEventCompleted = String(eventStatus || '').toUpperCase() === 'COMPLETED';
  const roundsLabel = bout?.rounds
    ? `${bout.rounds} Rounds`
    : (isMainEvent || bout?.isTitleFight ? '5 Rounds' : null);

  const methodText = bout?.method && bout.method !== 'Final' ? bout.method : '';
  const hasRoundClock = Number(bout?.round) > 0;
  const scheduledText = !f1Win && !f2Win && !isDrawOrNc && resultText
    ? formatBout(resultText)
    : '';

  return (
    <button
      type="button"
      className={`ufc-center-bout-btn ${isMainEvent ? 'is-main-event' : ''}`}
      onClick={() => onSelectBout(bout)}
      onMouseEnter={() => onPrefetchBout?.(bout)}
      onFocus={() => onPrefetchBout?.(bout)}
      aria-label={`Compare ${f1.name || 'Fighter 1'} versus ${f2.name || 'Fighter 2'}`}
    >
      <div className="ufc-center-bout-top">
        <div className="ufc-center-bout-meta">
          {isMainEvent && <span className="ufc-center-tag-main">Main Event</span>}
          {bout?.isTitleFight && <span className="ufc-center-tag-title">Title Bout</span>}
          {bout?.weightClass && (
            <span className="ufc-center-weight-class">{bout.weightClass}</span>
          )}
          {roundsLabel && <span className="ufc-center-rounds">{roundsLabel}</span>}
        </div>

        <span className="ufc-center-compare-hint">
          <CompareIcon />
          <span>{isEventCompleted || f1Win || f2Win ? 'Stats & Compare' : 'Compare & Last 5'}</span>
        </span>
      </div>

      <div className="ufc-center-bout-matchup">
        {/* Red Corner / Fighter 1 */}
        <div className={`ufc-center-fighter is-left ${f1Win ? 'is-winner' : f2Win ? 'is-loser' : ''}`}>
          <FighterAvatar fighter={f1} corner="red" isWinner={f1Win} />
          <div className="ufc-center-fighter-info">
            <div className="ufc-center-fighter-name-row">
              <span className="ufc-center-fighter-name">{f1.name || 'TBA'}</span>
              {f1RatingData && (
                <RatingBadge
                  ratingData={f1RatingData}
                  playerName={f1.name || 'Fighter 1'}
                  sport="ufc"
                  size="sm"
                  interactive={false}
                />
              )}
              {f1Win && (
                <span className="ufc-center-win-badge">
                  <CheckIcon />
                  WIN
                </span>
              )}
            </div>
            {f1.record && <span className="ufc-center-fighter-record">{f1.record}</span>}
          </div>
        </div>

        {/* Center VS / Outcome */}
        <div className="ufc-center-bout-center">
          <span className="ufc-center-vs-pill">VS</span>
          {(f1Win || f2Win || isDrawOrNc || methodText || hasRoundClock || scheduledText) && (
            <div className="ufc-center-outcome">
              {isDrawOrNc && <span className="ufc-center-outcome-draw">Draw / NC</span>}
              {methodText && <span className="ufc-center-outcome-method">{methodText}</span>}
              {hasRoundClock && (
                <span className="ufc-center-outcome-time">
                  R{bout.round}{bout.time ? ` · ${bout.time}` : ''}
                </span>
              )}
              {!methodText && !hasRoundClock && scheduledText && !isEventCompleted && (
                <span className="ufc-center-outcome-sched">{scheduledText}</span>
              )}
            </div>
          )}
        </div>

        {/* Blue Corner / Fighter 2 */}
        <div className={`ufc-center-fighter is-right ${f2Win ? 'is-winner' : f1Win ? 'is-loser' : ''}`}>
          <div className="ufc-center-fighter-info">
            <div className="ufc-center-fighter-name-row">
              {f2Win && (
                <span className="ufc-center-win-badge">
                  <CheckIcon />
                  WIN
                </span>
              )}
              {f2RatingData && (
                <RatingBadge
                  ratingData={f2RatingData}
                  playerName={f2.name || 'Fighter 2'}
                  sport="ufc"
                  size="sm"
                  interactive={false}
                />
              )}
              <span className="ufc-center-fighter-name">{f2.name || 'TBA'}</span>
            </div>
            {f2.record && <span className="ufc-center-fighter-record">{f2.record}</span>}
          </div>
          <FighterAvatar fighter={f2} corner="blue" isWinner={f2Win} />
        </div>
      </div>
    </button>
  );
}

/**
 * Displays the selected UFC event header plus Main Card and (when announced) Prelims.
 */
function UFCFightCard({ event, loading = false, onSelectBout, onPrefetchBout }) {
  const { formatDateTime } = useTimezone();

  if (loading && !event) {
    return (
      <section className="ufc-center-card-shell" aria-busy="true">
        <div className="ufc-center-event-banner is-skeleton">
          <div className="ufc-center-skel-line lg" />
          <div className="ufc-center-skel-line sm" />
        </div>
        <div className="ufc-center-bouts-list">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="ufc-center-bout-skeleton" />
          ))}
        </div>
      </section>
    );
  }

  if (!event) {
    return (
      <section className="ufc-center-empty-card">
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <polygon points="7.86 2 16.14 2 22 7.86 22 16.14 16.14 22 7.86 22 2 16.14 2 7.86 7.86 2" />
        </svg>
        <p>Select a fight night from the calendar above to inspect the card.</p>
      </section>
    );
  }

  const status = String(event.status || 'UPCOMING').toUpperCase();
  const statusSlug = status.toLowerCase();
  const formattedDateTime = formatDateTime(event, { includeWeekday: true, includeYear: true });

  const mainCard = Array.isArray(event.mainCard)
    ? event.mainCard
    : (Array.isArray(event.fightCard) ? event.fightCard : (Array.isArray(event.bouts) ? event.bouts : []));

  const prelims = Array.isArray(event.prelims) ? event.prelims : [];
  const showPrelims = Boolean(event.prelimsAnnounced) && prelims.length > 0;

  return (
    <section className="ufc-center-card-shell">
      {/* Compact Event Banner */}
      <header className="ufc-center-event-banner">
        <div className="ufc-center-event-heading">
          <div className="ufc-center-event-title-row">
            <h1 className="ufc-center-event-title">{event.name || 'UFC Event'}</h1>
            <span className={`ufc-center-status-badge status-${statusSlug}`}>
              {status === 'LIVE' && <span className="ufc-center-live-pulse" aria-hidden="true" />}
              {status}
            </span>
          </div>

          <div className="ufc-center-event-submeta">
            {formattedDateTime && (
              <span className="ufc-center-meta-item">
                <ClockIcon />
                <span className="ufc-center-mono">{formattedDateTime}</span>
              </span>
            )}
            {event.venue && (
              <span className="ufc-center-meta-item">
                <MapPinIcon />
                <span>{event.venue}</span>
              </span>
            )}
          </div>
        </div>

        <div className="ufc-center-event-counts">
          <span className="ufc-center-count-pill">
            {mainCard.length + (showPrelims ? prelims.length : 0)} Bouts
          </span>
        </div>
      </header>

      {/* Main Card */}
      <div className="ufc-center-section">
        <div className="ufc-center-section-head">
          <h2 className="ufc-center-section-title">Main Card</h2>
          <span className="ufc-center-section-count">{mainCard.length} {mainCard.length === 1 ? 'Bout' : 'Bouts'}</span>
        </div>

        {mainCard.length > 0 ? (
          <div className="ufc-center-bouts-list">
            {mainCard.map((bout, idx) => (
              <BoutRow
                key={bout.id || `${bout.fighter1?.name || 'f1'}-${bout.fighter2?.name || 'f2'}-${idx}`}
                bout={bout}
                isMainEvent={idx === 0 || Boolean(bout.isMainEvent)}
                eventStatus={status}
                onSelectBout={(selected) => onSelectBout(selected, event)}
                onPrefetchBout={onPrefetchBout}
              />
            ))}
          </div>
        ) : (
          <div className="ufc-center-empty-card compact">
            <p>Main card bouts will be posted once confirmed.</p>
          </div>
        )}
      </div>

      {/* Prelims — ONLY rendered when prelimsAnnounced is true AND prelims.length > 0 */}
      {showPrelims && (
        <div className="ufc-center-section">
          <div className="ufc-center-section-head">
            <h2 className="ufc-center-section-title">Prelims</h2>
            <span className="ufc-center-section-count">{prelims.length} {prelims.length === 1 ? 'Bout' : 'Bouts'}</span>
          </div>

          <div className="ufc-center-bouts-list">
            {prelims.map((bout, idx) => (
              <BoutRow
                key={bout.id || `prelim-${bout.fighter1?.name || 'f1'}-${bout.fighter2?.name || 'f2'}-${idx}`}
                bout={bout}
                isMainEvent={false}
                eventStatus={status}
                onSelectBout={(selected) => onSelectBout(selected, event)}
                onPrefetchBout={onPrefetchBout}
              />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

export default UFCFightCard;
