import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { formatDelta, formatRating, getRatingTier } from './ratingUtils.js';
import { RatingTooltip } from './RatingTooltip.jsx';
import './ratings.css';

/**
 * Color-coded CIR rating pill with optional live delta tick, 3-second pulse,
 * provisional sample indicator, and accessible hover/tap RatingTooltip.
 */
export function RatingBadge(props) {
  const {
    ratingData = null,
    rating: ratingProp,
    delta: deltaProp,
    lastDelta: lastDeltaProp,
    hasParticipated: hasParticipatedProp,
    isProvisional: isProvisionalProp,
    minutesPlayed: minutesPlayedProp,
    zScore: zScoreProp,
    breakdown: breakdownProp,
    playerName = '',
    sport = 'basketball',
    size = 'md',
    interactive = true,
    tooltipPlacement = 'auto',
    onClick,
    className = '',
  } = props;

  const hasLastDeltaProp = Object.prototype.hasOwnProperty.call(props, 'lastDelta');

  const resolvedRating = ratingProp ?? ratingData?.rating ?? null;
  const resolvedDelta = deltaProp ?? ratingData?.delta ?? null;
  const rawHasParticipated =
    hasParticipatedProp ??
    ratingData?.has_participated ??
    ratingData?.hasParticipated;
  const resolvedHasParticipated = rawHasParticipated !== false;
  const resolvedIsProvisional = Boolean(
    isProvisionalProp ??
      ratingData?.is_provisional ??
      ratingData?.isProvisional ??
      false,
  );
  const resolvedMinutes =
    minutesPlayedProp ??
    ratingData?.minutes_played ??
    ratingData?.minutesPlayed ??
    null;
  const resolvedZScore =
    zScoreProp ?? ratingData?.z_score ?? ratingData?.zScore ?? null;
  const resolvedBreakdown = breakdownProp ?? ratingData?.breakdown ?? null;

  const participated = resolvedHasParticipated !== false && resolvedRating != null;
  const tierInfo = getRatingTier(resolvedRating, participated);
  const formattedRating = formatRating(resolvedRating, participated);

  // Delta tick displays non-zero active delta (lastDelta preferred, falling back to payload delta)
  const effectiveDelta =
    lastDeltaProp !== undefined && lastDeltaProp !== null
      ? lastDeltaProp
      : resolvedDelta;
  const formattedDelta = participated ? formatDelta(effectiveDelta) : null;
  const deltaNum = formattedDelta !== null ? Number(formattedDelta) : 0;

  // Pulse class: active while `lastDelta` is non-zero, or when standalone `delta` is non-zero
  const pulseSource = hasLastDeltaProp ? lastDeltaProp : resolvedDelta;
  const formattedPulse = participated ? formatDelta(pulseSource) : null;
  const pulseDirection =
    formattedPulse !== null
      ? Number(formattedPulse) > 0
        ? 'up'
        : 'down'
      : null;

  // Tooltip open state: 'closed' | 'hover' | 'click'
  const [openMode, setOpenMode] = useState('closed');
  const isOpen = interactive && openMode !== 'closed';

  const wrapperRef = useRef(null);
  const hoverCloseTimerRef = useRef(null);
  const lastTouchTimeRef = useRef(0);
  const tooltipId = useId();

  const clearHoverCloseTimer = useCallback(() => {
    if (hoverCloseTimerRef.current) {
      clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearHoverCloseTimer();
    };
  }, [clearHoverCloseTimer]);

  const handleClose = useCallback(() => {
    clearHoverCloseTimer();
    setOpenMode('closed');
  }, [clearHoverCloseTimer]);

  const handleTouchStart = useCallback(() => {
    lastTouchTimeRef.current = Date.now();
  }, []);

  const handleMouseEnter = useCallback(() => {
    if (!interactive) return;
    // Ignore emulated mouseenter right after a mobile touch tap
    if (Date.now() - lastTouchTimeRef.current < 500) return;
    clearHoverCloseTimer();
    setOpenMode((prev) => (prev === 'click' ? 'click' : 'hover'));
  }, [interactive, clearHoverCloseTimer]);

  const handleMouseLeave = useCallback(() => {
    if (!interactive) return;
    clearHoverCloseTimer();
    hoverCloseTimerRef.current = setTimeout(() => {
      setOpenMode((prev) => (prev === 'hover' ? 'closed' : prev));
    }, 120);
  }, [interactive, clearHoverCloseTimer]);

  const handleClick = useCallback(
    (event) => {
      if (!interactive) return;
      event.stopPropagation();
      clearHoverCloseTimer();

      const nextMode = openMode === 'click' ? 'closed' : 'click';
      setOpenMode(nextMode);
      onClick?.(event, nextMode !== 'closed');
    },
    [interactive, clearHoverCloseTimer, openMode, onClick],
  );

  const titleParts = [
    participated ? `CIR ${formattedRating} (${tierInfo.label})` : 'Did not participate',
  ];
  if (participated && resolvedIsProvisional) {
    titleParts.push('Provisional');
  }
  if (formattedDelta) {
    titleParts.push(formattedDelta);
  }
  const titleText = titleParts.join(' · ');

  const ariaLabelParts = [
    playerName ? `${playerName} rating ${formattedRating}` : `Rating ${formattedRating}`,
    participated ? tierInfo.label : 'Did not participate',
  ];
  if (participated && resolvedIsProvisional) {
    ariaLabelParts.push('Provisional');
  }
  if (formattedDelta) {
    ariaLabelParts.push(`change ${formattedDelta}`);
  }
  const ariaLabel = ariaLabelParts.join(', ');

  const badgeClasses = [
    'cir-badge',
    `cir-badge--${size}`,
    `cir-tier-${tierInfo.tier}`,
    participated && resolvedIsProvisional ? 'cir-badge--provisional' : '',
    pulseDirection === 'up' ? 'cir-badge--pulse-up' : '',
    pulseDirection === 'down' ? 'cir-badge--pulse-down' : '',
    interactive ? 'cir-badge--interactive' : '',
    isOpen ? 'cir-badge--active' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const content = (
    <>
      <span className="cir-badge-value num-tabular">{formattedRating}</span>
      {deltaNum !== 0 && (
        <span
          className={`cir-delta-tick ${deltaNum > 0 ? 'cir-tick-up' : 'cir-tick-down'}`}
          aria-hidden="true"
        >
          {deltaNum > 0 ? '▲' : '▼'}
        </span>
      )}
    </>
  );

  if (!interactive) {
    return (
      <span className={badgeClasses} title={titleText} aria-label={ariaLabel}>
        {content}
      </span>
    );
  }

  return (
    <span ref={wrapperRef} className="cir-rating-wrapper">
      <button
        type="button"
        className={badgeClasses}
        title={titleText}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-controls={isOpen ? tooltipId : undefined}
        onTouchStart={handleTouchStart}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        onClick={handleClick}
      >
        {content}
      </button>

      <RatingTooltip
        id={tooltipId}
        isOpen={isOpen}
        onClose={handleClose}
        anchorRef={wrapperRef}
        playerName={playerName}
        rating={resolvedRating}
        delta={effectiveDelta}
        hasParticipated={participated}
        isProvisional={resolvedIsProvisional}
        minutesPlayed={resolvedMinutes}
        zScore={resolvedZScore}
        breakdown={resolvedBreakdown}
        sport={sport}
        placement={tooltipPlacement}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      />
    </span>
  );
}

export default RatingBadge;
