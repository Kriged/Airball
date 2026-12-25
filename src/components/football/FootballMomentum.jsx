import { useId, useMemo, useRef, useState } from 'react';
import { resolveMomentumColors } from './kitColors';

const VIEW_WIDTH = 1000;
const VIEW_HEIGHT = 176;
const MID_Y = VIEW_HEIGHT / 2;
const MAX_AMP = 72;

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function getGoalPeriod(minute) {
  if (minute <= 45) return 1;
  if (minute <= 90) return 2;
  return 3;
}

function formatClock(minute, addedTime) {
  const m = Number(minute) || 0;
  const a = Number(addedTime) || 0;
  return a > 0 ? `${m}'+${a}'` : `${m}'`;
}

function normalizeTeamSide(ev, homeAbbr, awayAbbr, homeSlug, awaySlug) {
  const side = String(ev?.team || ev?.teamSide || ev?.side || '').toLowerCase();
  if (side === 'home' || side === 'away') return side;
  const abbr = String(ev?.teamAbbr || '').toUpperCase();
  if (abbr && abbr === String(homeAbbr || '').toUpperCase()) return 'home';
  if (abbr && abbr === String(awayAbbr || '').toUpperCase()) return 'away';
  const slug = String(ev?.teamSlug || '').toLowerCase();
  if (slug && homeSlug && slug === String(homeSlug).toLowerCase()) return 'home';
  if (slug && awaySlug && slug === String(awaySlug).toLowerCase()) return 'away';
  return 'home';
}

/**
 * Build a smooth Fritsch-Carlson monotone cubic Hermite spline closed at MID_Y.
 * Never overshoots peaks/troughs and keeps consecutive max-pressure minutes flat-topped.
 */
function buildSmoothAreaPath(coords) {
  const n = coords.length;
  if (n === 0) return '';
  if (n === 1) {
    const { x, y } = coords[0];
    return `M ${x.toFixed(1)} ${MID_Y} L ${x.toFixed(1)} ${y.toFixed(1)} L ${x.toFixed(1)} ${MID_Y} Z`;
  }

  const dx = new Array(n - 1);
  const slopes = new Array(n - 1);
  for (let i = 0; i < n - 1; i += 1) {
    dx[i] = coords[i + 1].x - coords[i].x;
    slopes[i] = dx[i] !== 0 ? (coords[i + 1].y - coords[i].y) / dx[i] : 0;
  }

  const tangents = new Array(n).fill(0);
  tangents[0] = slopes[0];
  tangents[n - 1] = slopes[n - 2];

  for (let i = 1; i < n - 1; i += 1) {
    if (slopes[i - 1] * slopes[i] <= 0) {
      tangents[i] = 0;
    } else {
      tangents[i] = (slopes[i - 1] + slopes[i]) / 2;
    }
  }

  for (let i = 0; i < n - 1; i += 1) {
    if (slopes[i] === 0) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
    } else {
      const a = tangents[i] / slopes[i];
      const b = tangents[i + 1] / slopes[i];
      const sumSq = a * a + b * b;
      if (sumSq > 9) {
        const t = 3 / Math.sqrt(sumSq);
        tangents[i] = t * a * slopes[i];
        tangents[i + 1] = t * b * slopes[i];
      }
    }
  }

  const parts = [
    `M ${coords[0].x.toFixed(1)} ${MID_Y}`,
    `L ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`,
  ];

  const yMin = MID_Y - MAX_AMP;
  const yMax = MID_Y + MAX_AMP;
  for (let i = 0; i < n - 1; i += 1) {
    const h = dx[i] / 3;
    const p0 = coords[i];
    const p1 = coords[i + 1];
    const cp1x = p0.x + h;
    const cp1y = clamp(p0.y + tangents[i] * h, yMin, yMax);
    const cp2x = p1.x - h;
    const cp2y = clamp(p1.y - tangents[i + 1] * h, yMin, yMax);
    parts.push(
      `C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`,
    );
  }

  parts.push(`L ${coords[n - 1].x.toFixed(1)} ${MID_Y}`, 'Z');
  return parts.join(' ');
}

function SoccerBallIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true" className="fb-momentum-ball-svg">
      <circle cx="12" cy="12" r="10.2" fill="#f8fafc" stroke="#0f172a" strokeWidth="1.6" />
      <polygon points="12,6.4 16.4,9.6 14.7,14.8 9.3,14.8 7.6,9.6" fill="#0f172a" />
      <line x1="12" y1="6.4" x2="12" y2="2" stroke="#0f172a" strokeWidth="1.5" />
      <line x1="16.4" y1="9.6" x2="21.4" y2="8.2" stroke="#0f172a" strokeWidth="1.5" />
      <line x1="14.7" y1="14.8" x2="18.2" y2="19.6" stroke="#0f172a" strokeWidth="1.5" />
      <line x1="9.3" y1="14.8" x2="5.8" y2="19.6" stroke="#0f172a" strokeWidth="1.5" />
      <line x1="7.6" y1="9.6" x2="2.6" y2="8.2" stroke="#0f172a" strokeWidth="1.5" />
    </svg>
  );
}

/**
 * Football attack-momentum wave chart styled after FotMob's split-axis graph.
 * Home team renders above the baseline, away team below, using resolved
 * match-worn kit colors with automatic dark-surface & clash protection.
 */
function FootballMomentum({ game, momentum, events }) {
  const reactId = useId();
  const safeId = useMemo(() => reactId.replace(/[^a-zA-Z0-9_-]/g, ''), [reactId]);
  const stageRef = useRef(null);
  const [hoverIdx, setHoverIdx] = useState(null);
  const [hoveredGoal, setHoveredGoal] = useState(null);

  const rawPointsProp = Array.isArray(momentum) ? momentum : game?.momentum;
  const rawEventsProp = Array.isArray(events) ? events : game?.events;

  const homeName = game?.homeTeam?.name || game?.home || 'Home';
  const awayName = game?.awayTeam?.name || game?.away || 'Away';
  const homeAbbr = game?.homeTeam?.abbr || game?.homeAbbr || homeName.slice(0, 3).toUpperCase();
  const awayAbbr = game?.awayTeam?.abbr || game?.awayAbbr || awayName.slice(0, 3).toUpperCase();
  const homeSlug = game?.homeTeam?.slug || game?.homeSlug || '';
  const awaySlug = game?.awayTeam?.slug || game?.awaySlug || '';

  const statusUpper = String(game?.status || '').toUpperCase();
  const isFinal = statusUpper === 'FINAL' || statusUpper === 'FT' || statusUpper === 'COMPLETED' || statusUpper === 'AET' || statusUpper === 'PEN';
  const isHT = statusUpper === 'HT' || statusUpper === 'HALFTIME';

  const kitColors = useMemo(() => resolveMomentumColors(game, '#11241f'), [game]);

  const model = useMemo(() => {
    const rawPoints = Array.isArray(rawPointsProp) ? rawPointsProp : [];
    const rawEvents = Array.isArray(rawEventsProp) ? rawEventsProp : [];
    if (rawPoints.length === 0) return null;

    const p1 = rawPoints.filter((pt) => Number(pt?.period || (Number(pt?.minute) > 45 ? 2 : 1)) === 1);
    const p2 = rawPoints.filter((pt) => Number(pt?.period || (Number(pt?.minute) > 45 ? 2 : 1)) === 2);
    const et = rawPoints.filter((pt) => Number(pt?.period || 1) > 2);
    const hasET = et.length > 0;

    const htPct = hasET ? 38 : 50;
    const ftPct = hasET ? 76 : 100;
    const endLabel = hasET ? 'AET' : 'FT';

    const p1Span = htPct;
    const p2Span = ftPct - htPct;
    const etSpan = 100 - ftPct;

    const p1Denom = p2.length > 0 || isHT || isFinal ? Math.max(p1.length, 1) : Math.max(45, p1.length);
    const p2Denom = isFinal || hasET ? Math.max(p2.length, 1) : Math.max(45, p2.length);
    const etDenom = isFinal ? Math.max(et.length, 1) : Math.max(30, et.length);

    const positioned = [];
    const lookupByKey = new Map();

    p1.forEach((pt, idx) => {
      const xPct = ((idx + 0.5) / p1Denom) * p1Span;
      const val = clamp(Number(pt?.value) || 0, -100, 100);
      const entry = {
        ...pt,
        period: 1,
        xPct,
        x: (xPct / 100) * VIEW_WIDTH,
        y: MID_Y - (val / 100) * MAX_AMP,
        value: val,
      };
      positioned.push(entry);
      lookupByKey.set(`1:${pt.minute}:${pt.addedTime || 0}`, entry);
    });

    p2.forEach((pt, idx) => {
      const xPct = htPct + ((idx + 0.5) / p2Denom) * p2Span;
      const val = clamp(Number(pt?.value) || 0, -100, 100);
      const entry = {
        ...pt,
        period: 2,
        xPct,
        x: (xPct / 100) * VIEW_WIDTH,
        y: MID_Y - (val / 100) * MAX_AMP,
        value: val,
      };
      positioned.push(entry);
      lookupByKey.set(`2:${pt.minute}:${pt.addedTime || 0}`, entry);
    });

    et.forEach((pt, idx) => {
      const xPct = ftPct + ((idx + 0.5) / etDenom) * etSpan;
      const val = clamp(Number(pt?.value) || 0, -100, 100);
      const periodNum = Number(pt.period) || 3;
      const entry = {
        ...pt,
        period: periodNum,
        xPct,
        x: (xPct / 100) * VIEW_WIDTH,
        y: MID_Y - (val / 100) * MAX_AMP,
        value: val,
      };
      positioned.push(entry);
      lookupByKey.set(`${periodNum}:${pt.minute}:${pt.addedTime || 0}`, entry);
    });

    if (positioned.length === 0) return null;

    // Anchor baseline edges so waves rise crisply from 0' and taper smoothly at FT.
    const splineCoords = [{ x: 0, y: MID_Y }];
    positioned.forEach((pt) => splineCoords.push({ x: pt.x, y: pt.y }));
    const lastPt = positioned[positioned.length - 1];
    splineCoords.push({
      x: isFinal ? VIEW_WIDTH : Math.min(VIEW_WIDTH, lastPt.x + (VIEW_WIDTH / Math.max(rawPoints.length, 90)) * 0.5),
      y: MID_Y,
    });

    const areaPath = buildSmoothAreaPath(splineCoords);

    // Map goal events onto the exact same x coordinate system.
    const goalEvents = rawEvents.filter((ev) => {
      const t = String(ev?.type || '').toLowerCase();
      return (t === 'goal' || t === 'penalty_goal' || t === 'own_goal') && !t.includes('missed');
    });

    const placedGoals = goalEvents.map((ev, idx) => {
      const minute = Number(ev?.minute ?? ev?.min ?? 0);
      const addedTime = Number(ev?.addedTime) || 0;
      const period = getGoalPeriod(minute);
      const side = normalizeTeamSide(ev, homeAbbr, awayAbbr, homeSlug, awaySlug);
      const clock = formatClock(minute, addedTime);
      const exact = lookupByKey.get(`${period}:${minute}:${addedTime}`)
        || lookupByKey.get(`${period}:${minute}:0`);

      let xPct;
      if (exact) {
        xPct = exact.xPct;
      } else if (period === 1) {
        xPct = clamp(((minute + addedTime) / Math.max(45 + addedTime, 45)) * p1Span, 1, htPct - 0.5);
      } else if (period === 2) {
        xPct = clamp(htPct + ((minute - 45 + addedTime) / Math.max(45 + addedTime, 45)) * p2Span, htPct + 0.5, ftPct - 0.5);
      } else {
        xPct = clamp(ftPct + ((minute - 90 + addedTime) / 30) * etSpan, ftPct + 0.5, 99);
      }

      const rawType = String(ev?.type || '').toLowerCase();
      const tag = rawType === 'own_goal' ? ' (OG)' : rawType === 'penalty_goal' ? ' (P)' : '';
      return {
        id: `${side}-${minute}-${addedTime}-${idx}`,
        side,
        minute,
        addedTime,
        clock,
        scorer: `${ev?.player || ev?.scorer || 'Goal'}${tag}`,
        detail: ev?.detail || (ev?.assist ? `Assist: ${ev.assist}` : ''),
        xPct: clamp(xPct, 1.5, 98.5),
        row: 0,
      };
    });

    const assignRows = (list) => {
      const sorted = [...list].sort((a, b) => a.xPct - b.xPct);
      for (let i = 1; i < sorted.length; i += 1) {
        const prev = sorted[i - 1];
        if (Math.abs(sorted[i].xPct - prev.xPct) < 3.4 && prev.row === 0) {
          sorted[i].row = 1;
        }
      }
      return sorted;
    };

    const homeGoals = assignRows(placedGoals.filter((g) => g.side === 'home'));
    const awayGoals = assignRows(placedGoals.filter((g) => g.side === 'away'));

    return {
      positioned,
      areaPath,
      htPct,
      ftPct,
      hasET,
      endLabel,
      homeGoals,
      awayGoals,
      allGoals: [...homeGoals, ...awayGoals],
    };
  }, [rawPointsProp, rawEventsProp, homeAbbr, awayAbbr, homeSlug, awaySlug, isFinal, isHT]);

  if (!model) return null;

  const activePoint = hoverIdx !== null ? model.positioned[hoverIdx] : null;
  const activeGoalAtMinute = activePoint
    ? model.allGoals.find(
      (g) => g.minute === Number(activePoint.minute) && (g.addedTime || 0) === (Number(activePoint.addedTime) || 0),
    )
    : null;

  const selectIndexAtClientX = (clientX) => {
    const el = stageRef.current;
    if (!el || model.positioned.length === 0) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = clamp(((clientX - rect.left) / rect.width) * 100, 0, 100);
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < model.positioned.length; i += 1) {
      const dist = Math.abs(model.positioned[i].xPct - pct);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    setHoveredGoal(null);
    setHoverIdx(bestIdx);
  };

  const handlePointerMove = (e) => selectIndexAtClientX(e.clientX);

  const handleTouchMove = (e) => {
    if (e.touches && e.touches.length > 0) {
      selectIndexAtClientX(e.touches[0].clientX);
    }
  };

  const handlePointerLeave = () => {
    setHoverIdx(null);
    setHoveredGoal(null);
  };

  const tooltipData = hoveredGoal
    ? {
      xPct: hoveredGoal.xPct,
      clock: hoveredGoal.clock,
      teamAbbr: hoveredGoal.side === 'home' ? homeAbbr : awayAbbr,
      color: hoveredGoal.side === 'home' ? kitColors.home : kitColors.away,
      headline: hoveredGoal.scorer,
      sub: hoveredGoal.detail || 'Goal',
      isGoal: true,
    }
    : activePoint
      ? {
        xPct: activePoint.xPct,
        clock: activePoint.clock || formatClock(activePoint.minute, activePoint.addedTime),
        teamAbbr: activePoint.team === 'home' ? homeAbbr : awayAbbr,
        color: activePoint.team === 'home' ? kitColors.home : kitColors.away,
        headline: `${Math.round(Math.abs(activePoint.value))} momentum`,
        sub: activeGoalAtMinute ? `Goal: ${activeGoalAtMinute.scorer}` : '',
        isGoal: Boolean(activeGoalAtMinute),
      }
      : null;

  const homeClipId = `fb-mom-home-${safeId}`;
  const awayClipId = `fb-mom-away-${safeId}`;

  return (
    <div className="fb-momentum" aria-label="Match momentum">
      <div className="fb-momentum-head">
        <span className="fb-momentum-legend-item">
          <span className="fb-momentum-swatch" style={{ backgroundColor: kitColors.home }} aria-hidden="true" />
          <span>{homeAbbr}</span>
        </span>
        <h4 className="fb-momentum-title">Momentum</h4>
        <span className="fb-momentum-legend-item">
          <span>{awayAbbr}</span>
          <span className="fb-momentum-swatch" style={{ backgroundColor: kitColors.away }} aria-hidden="true" />
        </span>
      </div>

      <div
        ref={stageRef}
        className="fb-momentum-stage"
        onMouseMove={handlePointerMove}
        onMouseLeave={handlePointerLeave}
        onTouchStart={handleTouchMove}
        onTouchMove={handleTouchMove}
        onTouchEnd={handlePointerLeave}
      >
        {/* Home Goal Icons (perfect circles positioned over exact minute) */}
        <div className="fb-momentum-goals is-home">
          {model.homeGoals.map((g) => (
            <button
              key={g.id}
              type="button"
              className={`fb-momentum-goal-btn ${g.row === 1 ? 'is-stacked' : ''}`}
              style={{ left: `${g.xPct}%` }}
              aria-label={`${homeAbbr} goal ${g.clock}: ${g.scorer}`}
              onMouseEnter={() => {
                setHoverIdx(null);
                setHoveredGoal(g);
              }}
              onFocus={() => {
                setHoverIdx(null);
                setHoveredGoal(g);
              }}
              onBlur={() => setHoveredGoal(null)}
            >
              <SoccerBallIcon />
            </button>
          ))}
        </div>

        {/* Continuous Split-Axis Wave Chart */}
        <div className="fb-momentum-plot">
          <svg
            viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
            preserveAspectRatio="none"
            className="fb-momentum-svg"
            role="img"
            aria-label={`Attack momentum timeline for ${homeName} versus ${awayName}`}
          >
            <defs>
              <clipPath id={homeClipId}>
                <rect x="0" y="0" width={VIEW_WIDTH} height={MID_Y} />
              </clipPath>
              <clipPath id={awayClipId}>
                <rect x="0" y={MID_Y} width={VIEW_WIDTH} height={MID_Y} />
              </clipPath>
            </defs>

            {/* Half-time vertical dotted guide */}
            <line
              x1={(model.htPct / 100) * VIEW_WIDTH}
              y1="0"
              x2={(model.htPct / 100) * VIEW_WIDTH}
              y2={VIEW_HEIGHT}
              className="fb-momentum-ht-line"
            />

            {model.hasET && (
              <line
                x1={(model.ftPct / 100) * VIEW_WIDTH}
                y1="0"
                x2={(model.ftPct / 100) * VIEW_WIDTH}
                y2={VIEW_HEIGHT}
                className="fb-momentum-ht-line"
              />
            )}

            {/* Home momentum above baseline */}
            <path
              d={model.areaPath}
              fill={kitColors.home}
              clipPath={`url(#${homeClipId})`}
            />

            {/* Away momentum below baseline */}
            <path
              d={model.areaPath}
              fill={kitColors.away}
              clipPath={`url(#${awayClipId})`}
            />

            {/* Subtle horizontal zero baseline */}
            <line x1="0" y1={MID_Y} x2={VIEW_WIDTH} y2={MID_Y} className="fb-momentum-baseline" />
          </svg>

          {/* Scrub crosshair rendered as crisp 1px HTML line (no aspect distortion) */}
          {activePoint && (
            <div
              className="fb-momentum-crosshair"
              style={{ left: `${activePoint.xPct}%` }}
              aria-hidden="true"
            />
          )}
        </div>

        {/* Away Goal Icons */}
        <div className="fb-momentum-goals is-away">
          {model.awayGoals.map((g) => (
            <button
              key={g.id}
              type="button"
              className={`fb-momentum-goal-btn ${g.row === 1 ? 'is-stacked' : ''}`}
              style={{ left: `${g.xPct}%` }}
              aria-label={`${awayAbbr} goal ${g.clock}: ${g.scorer}`}
              onMouseEnter={() => {
                setHoverIdx(null);
                setHoveredGoal(g);
              }}
              onFocus={() => {
                setHoverIdx(null);
                setHoveredGoal(g);
              }}
              onBlur={() => setHoveredGoal(null)}
            >
              <SoccerBallIcon />
            </button>
          ))}
        </div>

        {/* Floating Tooltip */}
        {tooltipData && (
          <div
            className="fb-momentum-tooltip"
            style={{
              left: `${clamp(tooltipData.xPct, 14, 86)}%`,
            }}
            role="status"
          >
            <span className="fb-momentum-tooltip-row">
              <span className="fb-momentum-swatch" style={{ backgroundColor: tooltipData.color }} />
              <strong>{tooltipData.clock}</strong>
              <span className="fb-momentum-tooltip-team">{tooltipData.teamAbbr}</span>
            </span>
            <span className="fb-momentum-tooltip-val">{tooltipData.headline}</span>
            {tooltipData.sub && (
              <span className="fb-momentum-tooltip-sub">{tooltipData.sub}</span>
            )}
          </div>
        )}
      </div>

      {/* Bottom dotted axis: 0' ··· HT ··· FT */}
      <div className="fb-momentum-axis" aria-hidden="true">
        <span className="fb-momentum-axis-label">0&apos;</span>
        <span className="fb-momentum-axis-dots" />
        <span className="fb-momentum-axis-label">HT</span>
        <span className="fb-momentum-axis-dots" />
        {model.hasET && (
          <>
            <span className="fb-momentum-axis-label">FT</span>
            <span className="fb-momentum-axis-dots" style={{ flex: '0 0 21%' }} />
          </>
        )}
        <span className="fb-momentum-axis-label">{model.endLabel}</span>
      </div>
    </div>
  );
}

export default FootballMomentum;
