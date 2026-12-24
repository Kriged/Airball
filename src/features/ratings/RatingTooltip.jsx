import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  formatDelta,
  formatImpact,
  formatMinute,
  formatRating,
  getRatingTier,
} from './ratingUtils.js';
import './ratings.css';

function formatMinutesSummary(minutesPlayed) {
  if (minutesPlayed === null || minutesPlayed === undefined || minutesPlayed === '') {
    return null;
  }
  const num = Number(minutesPlayed);
  if (!Number.isFinite(num)) return null;
  const rounded = Math.round(num * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)} min`;
}

function formatZScore(zScore) {
  if (zScore === null || zScore === undefined || zScore === '') {
    return null;
  }
  const num = Number(zScore);
  if (!Number.isFinite(num)) return null;
  const sign = num > 0 ? '+' : '';
  return `z ${sign}${num.toFixed(2)}`;
}

/**
 * Explainability popover for a player's CIR rating.
 * Displays why a player earned their score via top positive/negative impact plays,
 * minutes played, z-score, and provisional sample-size context.
 */
export function RatingTooltip({
  isOpen = false,
  onClose,
  anchorRef = null,
  playerName = '',
  ratingData = null,
  rating: ratingProp,
  delta: deltaProp,
  hasParticipated: hasParticipatedProp,
  isProvisional: isProvisionalProp,
  minutesPlayed: minutesPlayedProp,
  zScore: zScoreProp,
  breakdown: breakdownProp,
  sport = 'basketball',
  placement = 'auto',
  onMouseEnter,
  onMouseLeave,
  id,
}) {
  const tooltipRef = useRef(null);

  const rating = ratingProp ?? ratingData?.rating ?? null;
  const delta = deltaProp ?? ratingData?.delta ?? null;
  const rawHasParticipated =
    hasParticipatedProp ??
    ratingData?.has_participated ??
    ratingData?.hasParticipated;
  const hasParticipated = rawHasParticipated !== false;
  const isProvisional = Boolean(
    isProvisionalProp ??
      ratingData?.is_provisional ??
      ratingData?.isProvisional ??
      false,
  );
  const minutesPlayed =
    minutesPlayedProp ??
    ratingData?.minutes_played ??
    ratingData?.minutesPlayed ??
    null;
  const zScore = zScoreProp ?? ratingData?.z_score ?? ratingData?.zScore ?? null;
  const breakdown = breakdownProp ?? ratingData?.breakdown ?? null;

  const participated = hasParticipated !== false && rating != null;
  const tierInfo = getRatingTier(rating, participated);
  const formattedRating = formatRating(rating, participated);
  const formattedDelta = participated ? formatDelta(delta) : null;
  const minutesLabel = formatMinutesSummary(minutesPlayed);
  const zScoreLabel = participated ? formatZScore(zScore) : null;

  const positiveEvents = Array.isArray(breakdown?.positive) ? breakdown.positive : [];
  const negativeEvents = Array.isArray(breakdown?.negative) ? breakdown.negative : [];
  const hasEvents = positiveEvents.length > 0 || negativeEvents.length > 0;

  // Close on Escape or outside click/tap
  useEffect(() => {
    if (!isOpen) return undefined;

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose?.();
      }
    };

    const handleOutsidePress = (event) => {
      const target = event.target;
      if (!target) return;
      if (tooltipRef.current?.contains(target)) return;
      if (anchorRef?.current?.contains(target)) return;
      onClose?.();
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleOutsidePress);
    document.addEventListener('touchstart', handleOutsidePress, { passive: true });

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleOutsidePress);
      document.removeEventListener('touchstart', handleOutsidePress);
    };
  }, [isOpen, onClose, anchorRef]);

  // Viewport-safe fixed positioning on desktop to avoid clipping inside overflow table wrappers
  useLayoutEffect(() => {
    if (!isOpen) return undefined;
    const tooltipEl = tooltipRef.current;
    if (!tooltipEl) return undefined;

    const updatePosition = () => {
      if (typeof window === 'undefined') return;
      if (window.innerWidth <= 640) {
        // Mobile sheet positioning is handled by CSS media query
        tooltipEl.style.position = '';
        tooltipEl.style.top = '';
        tooltipEl.style.left = '';
        tooltipEl.style.right = '';
        tooltipEl.style.bottom = '';
        return;
      }

      const anchorEl = anchorRef?.current;
      if (!anchorEl) return;

      const anchorRect = anchorEl.getBoundingClientRect();
      if (anchorRect.width === 0 && anchorRect.height === 0) return;

      const tooltipRect = tooltipEl.getBoundingClientRect();
      const width = tooltipRect.width || 304;
      const height = tooltipRect.height || 220;
      const gutter = 12;
      const offset = 8;

      let left = anchorRect.left + anchorRect.width / 2 - width / 2;
      left = Math.max(gutter, Math.min(left, window.innerWidth - width - gutter));

      const spaceAbove = anchorRect.top - gutter;
      const spaceBelow = window.innerHeight - anchorRect.bottom - gutter;

      let placeTop = placement === 'top';
      if (placement === 'auto') {
        placeTop = spaceAbove >= height + offset || spaceAbove >= spaceBelow;
      }

      let top = placeTop
        ? anchorRect.top - height - offset
        : anchorRect.bottom + offset;

      top = Math.max(gutter, Math.min(top, window.innerHeight - height - gutter));

      tooltipEl.style.position = 'fixed';
      tooltipEl.style.top = `${Math.round(top)}px`;
      tooltipEl.style.left = `${Math.round(left)}px`;
      tooltipEl.style.right = 'auto';
      tooltipEl.style.bottom = 'auto';
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);

    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [isOpen, anchorRef, placement, positiveEvents.length, negativeEvents.length, isProvisional]);

  if (!isOpen) return null;

  const trimmedName = typeof playerName === 'string' ? playerName.trim() : '';
  const article = formattedRating.startsWith('8') ? 'an' : 'a';
  const headingText = participated
    ? trimmedName
      ? `Why is ${trimmedName} ${article} ${formattedRating}?`
      : `Rating Breakdown`
    : trimmedName
      ? `${trimmedName} — Rating Breakdown`
      : 'Rating Breakdown';

  const tooltipNode = (
    <div
      ref={tooltipRef}
      id={id}
      role="dialog"
      aria-label={headingText}
      className="cir-tooltip"
      onClick={(e) => e.stopPropagation()}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      <div className="cir-tooltip-header">
        <div className="cir-tooltip-title-group">
          <div className="cir-tooltip-title">{headingText}</div>
          <div className="cir-tooltip-meta">
            <span
              className={`cir-tooltip-score-chip cir-tier-${tierInfo.tier}`}
            >
              {formattedRating}
            </span>
            {participated && (
              <span className="cir-tooltip-tier-name">{tierInfo.label}</span>
            )}
            {formattedDelta && (
              <span
                className={`cir-tooltip-delta ${
                  Number(delta) > 0 ? 'cir-delta-pos' : 'cir-delta-neg'
                }`}
              >
                {formattedDelta}
              </span>
            )}
            {minutesLabel && (
              <span className="cir-tooltip-stat num-tabular">{minutesLabel}</span>
            )}
            {zScoreLabel && (
              <span className="cir-tooltip-stat num-tabular">{zScoreLabel}</span>
            )}
          </div>
        </div>
        <button
          type="button"
          className="cir-tooltip-close"
          onClick={(e) => {
            e.stopPropagation();
            onClose?.();
          }}
          aria-label="Close rating breakdown"
        >
          ×
        </button>
      </div>

      {participated && isProvisional && (
        <div className="cir-tooltip-provisional" role="note">
          Provisional rating — small sample size of minutes played.
        </div>
      )}

      {!participated ? (
        <div className="cir-tooltip-empty">
          No active minutes or match events logged yet.
        </div>
      ) : !hasEvents ? (
        <div className="cir-tooltip-empty">
          No major impact events logged yet
        </div>
      ) : (
        <div className="cir-tooltip-sections">
          {positiveEvents.length > 0 && (
            <div className="cir-tooltip-section">
              <div className="cir-tooltip-section-label cir-section-pos">
                Positive Impact
              </div>
              <ul className="cir-tooltip-events">
                {positiveEvents.map((ev, idx) => {
                  const minStamp = formatMinute(ev?.minute, sport);
                  const impactStr = formatImpact(ev?.impact);
                  return (
                    <li
                      key={`pos-${idx}-${ev?.minute ?? 'm'}`}
                      className="cir-tooltip-event-row"
                    >
                      <span className="cir-event-minute num-tabular">
                        {minStamp || '—'}
                      </span>
                      <span className="cir-event-label">
                        {ev?.label || ev?.event_type || 'Positive play'}
                      </span>
                      <span className="cir-event-impact cir-impact-pos num-tabular">
                        {impactStr ?? '+0.00'}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {negativeEvents.length > 0 && (
            <div className="cir-tooltip-section">
              <div className="cir-tooltip-section-label cir-section-neg">
                Negative Impact
              </div>
              <ul className="cir-tooltip-events">
                {negativeEvents.map((ev, idx) => {
                  const minStamp = formatMinute(ev?.minute, sport);
                  const impactStr = formatImpact(ev?.impact);
                  return (
                    <li
                      key={`neg-${idx}-${ev?.minute ?? 'm'}`}
                      className="cir-tooltip-event-row"
                    >
                      <span className="cir-event-minute num-tabular">
                        {minStamp || '—'}
                      </span>
                      <span className="cir-event-label">
                        {ev?.label || ev?.event_type || 'Negative play'}
                      </span>
                      <span className="cir-event-impact cir-impact-neg num-tabular">
                        {impactStr ?? '-0.00'}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(tooltipNode, document.body);
  }
  return tooltipNode;
}

export default RatingTooltip;
