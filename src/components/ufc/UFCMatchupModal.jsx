import { useEffect, useState } from 'react';
import { cachedFetch, peekCachedFetch } from '../../utils/cache';
import { useFighterPhoto } from '../../utils/useFighterPhoto';
import { RatingBadge, useLiveRatings } from '../../features/ratings';

function CloseIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}

function FighterSilhouetteIcon() {
  return (
    <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  );
}

function ModalFighterAvatar({ fighter, fallbackFighter, corner }) {
  const name = fighter?.name || fallbackFighter?.name || 'TBA';
  const directPhoto = fighter?.photoUrl || fallbackFighter?.photoUrl || '';
  const fetchedPhoto = useFighterPhoto(directPhoto ? '' : name);
  const src = directPhoto || fetchedPhoto;
  const [failed, setFailed] = useState(false);

  const cornerClass = corner === 'red' ? 'corner-red' : 'corner-blue';

  if (src && !failed) {
    return (
      <img
        src={src}
        alt={name}
        className={`ufc-center-modal-avatar ${cornerClass}`}
        onError={() => setFailed(true)}
      />
    );
  }

  return (
    <div className={`ufc-center-modal-avatar-fallback ${cornerClass}`} aria-hidden="true">
      <FighterSilhouetteIcon />
    </div>
  );
}

function parseNumeric(val) {
  if (val === null || val === undefined || val === '' || val === '—') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const str = String(val).trim();
  // Handle height like 5'11" or 6' 2"
  const ftIn = str.match(/^(\d+)\s*['′]\s*(\d+)\s*["″]?$/);
  if (ftIn) return Number(ftIn[1]) * 12 + Number(ftIn[2]);
  const cleaned = str.replace(/[%"]/g, '').replace(/lbs?/i, '').trim();
  const num = parseFloat(cleaned);
  return Number.isFinite(num) ? num : null;
}

function pickStat(fighter, keys) {
  if (!fighter) return null;
  const sources = [fighter, fighter.stats, fighter.taleOfTheTape, fighter.tale_of_the_tape, fighter.physical];
  for (const src of sources) {
    if (!src || typeof src !== 'object') continue;
    for (const k of keys) {
      const val = src[k];
      if (val !== undefined && val !== null && val !== '') return val;
    }
  }
  return null;
}

function formatRate(val) {
  if (val === null || val === undefined || val === '') return '—';
  const n = Number(val);
  return Number.isFinite(n) ? n.toFixed(2) : String(val);
}

function formatPercent(val) {
  if (val === null || val === undefined || val === '') return '—';
  if (typeof val === 'string' && val.includes('%')) return val;
  const n = Number(val);
  if (!Number.isFinite(n)) return String(val);
  const pct = n <= 1 && n > 0 ? Math.round(n * 100) : Math.round(n);
  return `${pct}%`;
}

function formatShortFightDate(rawDate) {
  if (!rawDate) return '';
  const str = String(rawDate).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    const [y, m, d] = str.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
    return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(dt);
  }
  const dt = new Date(str);
  if (!Number.isNaN(dt.getTime())) {
    return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(dt);
  }
  // Strip trailing year from strings like "Sep 14, 2024"
  return str.replace(/,?\s*\d{4}$/, '');
}

function normalizeResultPill(rawResult) {
  const s = String(rawResult || '').trim().toUpperCase();
  if (s === 'W' || s === 'WIN') return { code: 'W', cls: 'is-win' };
  if (s === 'L' || s === 'LOSS') return { code: 'L', cls: 'is-loss' };
  if (s === 'D' || s === 'DRAW') return { code: 'D', cls: 'is-draw' };
  if (s === 'NC' || s.includes('NO CONTEST')) return { code: 'NC', cls: 'is-nc' };
  return { code: s ? s.slice(0, 2) : '—', cls: 'is-nc' };
}

function TapeRow({ label, v1, v2, n1, n2, higherIsBetter = true, showBar = true }) {
  const disp1 = v1 !== null && v1 !== undefined && v1 !== '' ? String(v1) : '—';
  const disp2 = v2 !== null && v2 !== undefined && v2 !== '' ? String(v2) : '—';

  const hasBothNums = n1 !== null && n2 !== null && (n1 > 0 || n2 > 0);
  let f1Pct = 50;
  let f2Pct = 50;
  let f1Edge = false;
  let f2Edge = false;

  if (hasBothNums) {
    const maxVal = Math.max(n1, n2, 1);
    f1Pct = Math.max(8, Math.round((n1 / maxVal) * 100));
    f2Pct = Math.max(8, Math.round((n2 / maxVal) * 100));
    if (n1 !== n2) {
      if (higherIsBetter) {
        f1Edge = n1 > n2;
        f2Edge = n2 > n1;
      } else {
        f1Edge = n1 < n2;
        f2Edge = n2 < n1;
      }
    }
  }

  return (
    <div className="ufc-center-tape-row">
      <div className={`ufc-center-tape-val is-left ${f1Edge ? 'has-edge' : ''}`}>{disp1}</div>

      <div className="ufc-center-tape-middle">
        <span className="ufc-center-tape-label">{label}</span>
        {showBar && (
          <div className="ufc-center-dual-bars" aria-hidden="true">
            <div className="ufc-center-bar-track is-left">
              <div
                className={`ufc-center-bar-fill is-red ${f1Edge ? 'is-leading' : ''}`}
                style={{ width: `${hasBothNums ? f1Pct : 0}%` }}
              />
            </div>
            <div className="ufc-center-bar-track is-right">
              <div
                className={`ufc-center-bar-fill is-blue ${f2Edge ? 'is-leading' : ''}`}
                style={{ width: `${hasBothNums ? f2Pct : 0}%` }}
              />
            </div>
          </div>
        )}
      </div>

      <div className={`ufc-center-tape-val is-right ${f2Edge ? 'has-edge' : ''}`}>{disp2}</div>
    </div>
  );
}

function LastFiveColumn({ fighterName, fights, corner }) {
  const list = Array.isArray(fights) ? fights.slice(0, 5) : [];

  return (
    <div className={`ufc-center-last5-col ${corner === 'red' ? 'corner-red' : 'corner-blue'}`}>
      <div className="ufc-center-last5-head">
        <span className={`ufc-center-corner-dot ${corner === 'red' ? 'is-red' : 'is-blue'}`} aria-hidden="true" />
        <h4 className="ufc-center-last5-title">{fighterName}&apos;s Last 5 Fights</h4>
      </div>

      {list.length === 0 ? (
        <div className="ufc-center-last5-empty">
          No recorded UFC bouts (UFC debut or stats unavailable)
        </div>
      ) : (
        <ul className="ufc-center-last5-list">
          {list.map((fight, idx) => {
            const pill = normalizeResultPill(fight.result || fight.outcome);
            const opponent = fight.opponent || fight.opponentName || fight.opponent_name || 'Opponent';
            const method = fight.method || fight.decision || '—';
            const round = Number(fight.round) > 0 ? `R${fight.round}` : '';
            const time = fight.time || '';
            const roundTime = [round, time].filter(Boolean).join(' ');
            const eventName = fight.event || fight.eventName || fight.event_name || '';
            const shortDate = formatShortFightDate(fight.date);

            return (
              <li key={fight.id || `${opponent}-${idx}`} className="ufc-center-last5-row">
                <span className={`ufc-center-res-pill ${pill.cls}`}>{pill.code}</span>
                <div className="ufc-center-last5-main">
                  <div className="ufc-center-last5-opp">{opponent}</div>
                  <div className="ufc-center-last5-sub">
                    <span>{method}</span>
                    {roundTime && <span>· {roundTime}</span>}
                  </div>
                </div>
                <div className="ufc-center-last5-meta">
                  {eventName && <span className="ufc-center-last5-ev">{eventName}</span>}
                  {shortDate && <span className="ufc-center-last5-date">{shortDate}</span>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function buildFighterCirData(fighter, baseFighter, liveEntry) {
  const rating =
    liveEntry?.rating ??
    fighter?.cirRating ??
    baseFighter?.cirRating ??
    fighter?.rating ??
    baseFighter?.rating ??
    null;
  if (rating == null && !liveEntry) return null;

  const base = { ...(baseFighter || {}), ...(fighter || {}), ...(liveEntry || {}) };
  return {
    ...base,
    rating,
    delta:
      liveEntry?.delta ??
      fighter?.delta ??
      fighter?.ratingDelta ??
      baseFighter?.delta ??
      baseFighter?.ratingDelta ??
      null,
    has_participated:
      liveEntry?.has_participated ??
      liveEntry?.hasParticipated ??
      fighter?.has_participated ??
      fighter?.hasParticipated ??
      baseFighter?.has_participated ??
      baseFighter?.hasParticipated ??
      true,
    is_provisional:
      liveEntry?.is_provisional ??
      liveEntry?.isProvisional ??
      fighter?.is_provisional ??
      fighter?.isProvisional ??
      baseFighter?.is_provisional ??
      baseFighter?.isProvisional ??
      false,
    z_score:
      liveEntry?.z_score ??
      liveEntry?.zScore ??
      fighter?.z_score ??
      fighter?.zScore ??
      baseFighter?.z_score ??
      baseFighter?.zScore ??
      null,
    breakdown:
      liveEntry?.breakdown ??
      fighter?.breakdown ??
      baseFighter?.breakdown ??
      null,
  };
}

function formatLandedAttempted(landed, attempted) {
  if (landed === null || landed === undefined) return '—';
  if (attempted === null || attempted === undefined) return String(landed);
  return `${landed}/${attempted}`;
}

function parseControlTimeSeconds(val) {
  if (!val || typeof val !== 'string') return null;
  const parts = val.trim().split(':');
  if (parts.length !== 2) return null;
  const mins = Number(parts[0]);
  const secs = Number(parts[1]);
  if (!Number.isFinite(mins) || !Number.isFinite(secs)) return null;
  return mins * 60 + secs;
}

function buildFightStatsRows(s1, s2) {
  const overview = [
    {
      label: 'Knockdowns',
      v1: s1?.knockdowns ?? null,
      v2: s2?.knockdowns ?? null,
      n1: parseNumeric(s1?.knockdowns),
      n2: parseNumeric(s2?.knockdowns),
    },
    {
      label: 'Sig. Strikes',
      v1: formatLandedAttempted(s1?.sigStrikesLanded, s1?.sigStrikesAttempted),
      v2: formatLandedAttempted(s2?.sigStrikesLanded, s2?.sigStrikesAttempted),
      n1: parseNumeric(s1?.sigStrikesLanded),
      n2: parseNumeric(s2?.sigStrikesLanded),
    },
    {
      label: 'Total Strikes',
      v1: formatLandedAttempted(s1?.totalStrikesLanded, s1?.totalStrikesAttempted),
      v2: formatLandedAttempted(s2?.totalStrikesLanded, s2?.totalStrikesAttempted),
      n1: parseNumeric(s1?.totalStrikesLanded),
      n2: parseNumeric(s2?.totalStrikesLanded),
    },
    {
      label: 'Takedowns',
      v1: formatLandedAttempted(s1?.takedownsLanded, s1?.takedownsAttempted),
      v2: formatLandedAttempted(s2?.takedownsLanded, s2?.takedownsAttempted),
      n1: parseNumeric(s1?.takedownsLanded),
      n2: parseNumeric(s2?.takedownsLanded),
    },
    {
      label: 'Sub. Attempts',
      v1: s1?.submissions ?? null,
      v2: s2?.submissions ?? null,
      n1: parseNumeric(s1?.submissions),
      n2: parseNumeric(s2?.submissions),
    },
    {
      label: 'Control Time',
      v1: s1?.controlTime ?? null,
      v2: s2?.controlTime ?? null,
      n1: parseControlTimeSeconds(s1?.controlTime),
      n2: parseControlTimeSeconds(s2?.controlTime),
    },
    {
      label: 'Reversals',
      v1: s1?.reversals ?? null,
      v2: s2?.reversals ?? null,
      n1: parseNumeric(s1?.reversals),
      n2: parseNumeric(s2?.reversals),
    },
  ].filter((r) => r.v1 !== null && r.v1 !== '—' || r.v2 !== null && r.v2 !== '—');

  const targets = [
    {
      label: 'Head',
      v1: formatLandedAttempted(s1?.headStrikesLanded, s1?.headStrikesAttempted),
      v2: formatLandedAttempted(s2?.headStrikesLanded, s2?.headStrikesAttempted),
      n1: parseNumeric(s1?.headStrikesLanded),
      n2: parseNumeric(s2?.headStrikesLanded),
    },
    {
      label: 'Body',
      v1: formatLandedAttempted(s1?.bodyStrikesLanded, s1?.bodyStrikesAttempted),
      v2: formatLandedAttempted(s2?.bodyStrikesLanded, s2?.bodyStrikesAttempted),
      n1: parseNumeric(s1?.bodyStrikesLanded),
      n2: parseNumeric(s2?.bodyStrikesLanded),
    },
    {
      label: 'Leg',
      v1: formatLandedAttempted(s1?.legStrikesLanded, s1?.legStrikesAttempted),
      v2: formatLandedAttempted(s2?.legStrikesLanded, s2?.legStrikesAttempted),
      n1: parseNumeric(s1?.legStrikesLanded),
      n2: parseNumeric(s2?.legStrikesLanded),
    },
  ].filter((r) => r.v1 !== '—' || r.v2 !== '—');

  const positions = [
    {
      label: 'Distance',
      v1: formatLandedAttempted(s1?.distanceStrikesLanded, s1?.distanceStrikesAttempted),
      v2: formatLandedAttempted(s2?.distanceStrikesLanded, s2?.distanceStrikesAttempted),
      n1: parseNumeric(s1?.distanceStrikesLanded),
      n2: parseNumeric(s2?.distanceStrikesLanded),
    },
    {
      label: 'Clinch',
      v1: formatLandedAttempted(s1?.clinchStrikesLanded, s1?.clinchStrikesAttempted),
      v2: formatLandedAttempted(s2?.clinchStrikesLanded, s2?.clinchStrikesAttempted),
      n1: parseNumeric(s1?.clinchStrikesLanded),
      n2: parseNumeric(s2?.clinchStrikesLanded),
    },
    {
      label: 'Ground',
      v1: formatLandedAttempted(s1?.groundStrikesLanded, s1?.groundStrikesAttempted),
      v2: formatLandedAttempted(s2?.groundStrikesLanded, s2?.groundStrikesAttempted),
      n1: parseNumeric(s1?.groundStrikesLanded),
      n2: parseNumeric(s2?.groundStrikesLanded),
    },
  ].filter((r) => r.v1 !== '—' || r.v2 !== '—');

  return { overview, targets, positions };
}

/**
 * Accessible Matchup Inspector Modal: Fight Stats + Tale of the Tape + Last 5 Fights.
 */
function UFCMatchupModal({ bout, event, onClose }) {
  const f1Base = bout?.fighter1 || {};
  const f2Base = bout?.fighter2 || {};
  const f1Name = f1Base.name || 'Fighter 1';
  const f2Name = f2Base.name || 'Fighter 2';
  const f1Id = f1Base.id || '';
  const f2Id = f2Base.id || '';

  const params = new URLSearchParams();
  if (f1Id) params.set('f1_id', f1Id);
  if (f1Name) params.set('f1_name', f1Name);
  if (f2Id) params.set('f2_id', f2Id);
  if (f2Name) params.set('f2_name', f2Name);
  const matchupUrl = `/api/ufc/matchup?${params.toString()}`;

  const matchupKey = `${f1Id}::${f1Name}::${f2Id}::${f2Name}`;
  const [fetchState, setFetchState] = useState(() => {
    const cached = peekCachedFetch(matchupUrl);
    return cached ? { key: matchupKey, data: cached, error: false } : { key: null, data: null, error: false };
  });
  const cachedMatchup = fetchState.key === matchupKey ? fetchState.data : peekCachedFetch(matchupUrl);
  const loading = fetchState.key !== matchupKey && !cachedMatchup;
  const matchupData = cachedMatchup || null;
  const fetchError = fetchState.key === matchupKey ? fetchState.error : false;

  const boutStatus = String(bout?.status || event?.status || '').toUpperCase();
  const hasBoutOutcome = Boolean(f1Base.winner || f2Base.winner);
  const shouldFetchFightStats = Boolean(
    bout?.id && (hasBoutOutcome || boutStatus === 'LIVE' || boutStatus === 'COMPLETED' || boutStatus === 'FINAL')
  );
  const shouldFetchRatings = shouldFetchFightStats;

  const statsParams = new URLSearchParams();
  const resolvedEventId = bout?.eventId || event?.id || '';
  if (resolvedEventId) statsParams.set('event_id', String(resolvedEventId));
  if (f1Id) statsParams.set('f1_id', String(f1Id));
  if (f2Id) statsParams.set('f2_id', String(f2Id));
  if (f1Name) statsParams.set('f1_name', f1Name);
  if (f2Name) statsParams.set('f2_name', f2Name);
  const fightStatsUrl = bout?.id
    ? `/api/ufc/bouts/${encodeURIComponent(String(bout.id))}/stats?${statsParams.toString()}`
    : '';
  const fightStatsKey = `${bout?.id || ''}::${resolvedEventId}`;

  const [fightStatsState, setFightStatsState] = useState(() => {
    if (!shouldFetchFightStats || !fightStatsUrl) return { key: fightStatsKey, data: null };
    const cached = peekCachedFetch(fightStatsUrl);
    return cached ? { key: fightStatsKey, data: cached } : { key: null, data: null };
  });
  const cachedFightStats = shouldFetchFightStats && fightStatsUrl
    ? (fightStatsState.key === fightStatsKey ? fightStatsState.data : peekCachedFetch(fightStatsUrl))
    : null;
  const fightStatsLoading = shouldFetchFightStats && fightStatsState.key !== fightStatsKey && !cachedFightStats;
  const fightStatsData = cachedFightStats || null;
  const { ratings: liveRatings, lastDeltas } = useLiveRatings(bout?.id, {
    sport: 'ufc',
    isLive: boutStatus === 'LIVE',
    enabled: shouldFetchRatings,
  });

  // Lock background scroll and bind Escape key
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;

    cachedFetch(matchupUrl)
      .then((data) => {
        if (cancelled) return;
        setFetchState({ key: matchupKey, data: data || null, error: false });
      })
      .catch(() => {
        if (cancelled) return;
        setFetchState({ key: matchupKey, data: null, error: true });
      });

    return () => {
      cancelled = true;
    };
  }, [matchupUrl, matchupKey]);

  useEffect(() => {
    if (!shouldFetchFightStats || !fightStatsUrl) return undefined;
    let cancelled = false;

    cachedFetch(fightStatsUrl)
      .then((data) => {
        if (cancelled) return;
        setFightStatsState({ key: fightStatsKey, data: data || null });
      })
      .catch(() => {
        if (cancelled) return;
        setFightStatsState({ key: fightStatsKey, data: null });
      });

    return () => {
      cancelled = true;
    };
  }, [shouldFetchFightStats, fightStatsUrl, fightStatsKey]);

  const f1 = matchupData?.fighter1 || f1Base;
  const f2 = matchupData?.fighter2 || f2Base;
  const statsComp = matchupData?.stats_comparison || matchupData?.statsComparison || {};

  const fightStatsS1 = fightStatsData?.fighter1?.stats || null;
  const fightStatsS2 = fightStatsData?.fighter2?.stats || null;
  const hasFightStats = Boolean(fightStatsData?.available && (fightStatsS1 || fightStatsS2));
  const fightStatsRows = hasFightStats
    ? buildFightStatsRows(fightStatsS1, fightStatsS2)
    : { overview: [], targets: [], positions: [] };

  const f1LiveKey =
    [f1?.id, f1Base?.id, bout?.id != null ? `${bout.id}:red` : null]
      .filter((v) => v !== null && v !== undefined && v !== '')
      .find((k) => liveRatings?.[k] != null) ?? null;
  const f2LiveKey =
    [f2?.id, f2Base?.id, bout?.id != null ? `${bout.id}:blue` : null]
      .filter((v) => v !== null && v !== undefined && v !== '')
      .find((k) => liveRatings?.[k] != null) ?? null;

  const f1CirData = buildFighterCirData(f1, f1Base, f1LiveKey ? liveRatings[f1LiveKey] : null);
  const f2CirData = buildFighterCirData(f2, f2Base, f2LiveKey ? liveRatings[f2LiveKey] : null);

  const f1Last5 = f1?.lastFiveFights || matchupData?.fighter1Last5 || matchupData?.f1_last5 || f1?.last5 || f1?.last_5 || f1?.recentFights || [];
  const f2Last5 = f2?.lastFiveFights || matchupData?.fighter2Last5 || matchupData?.f2_last5 || f2?.last5 || f2?.last_5 || f2?.recentFights || [];

  const roundsLabel = bout?.rounds
    ? `${bout.rounds} Rounds`
    : (bout?.isMainEvent || bout?.isTitleFight ? '5 Rounds' : '3 Rounds');

  const physicalRows = [
    {
      label: 'Record',
      v1: pickStat(f1, ['record']) || f1Base.record,
      v2: pickStat(f2, ['record']) || f2Base.record,
      showBar: false,
    },
    {
      label: 'Age',
      v1: pickStat(f1, ['age']),
      v2: pickStat(f2, ['age']),
      n1: parseNumeric(pickStat(f1, ['age'])),
      n2: parseNumeric(pickStat(f2, ['age'])),
      higherIsBetter: false,
    },
    {
      label: 'Height',
      v1: pickStat(f1, ['height']),
      v2: pickStat(f2, ['height']),
      n1: parseNumeric(pickStat(f1, ['height'])),
      n2: parseNumeric(pickStat(f2, ['height'])),
    },
    {
      label: 'Reach',
      v1: pickStat(f1, ['reach']),
      v2: pickStat(f2, ['reach']),
      n1: parseNumeric(pickStat(f1, ['reach'])),
      n2: parseNumeric(pickStat(f2, ['reach'])),
    },
    {
      label: 'Weight',
      v1: pickStat(f1, ['weight']),
      v2: pickStat(f2, ['weight']),
      n1: parseNumeric(pickStat(f1, ['weight'])),
      n2: parseNumeric(pickStat(f2, ['weight'])),
      showBar: false,
    },
    {
      label: 'Stance',
      v1: pickStat(f1, ['stance']),
      v2: pickStat(f2, ['stance']),
      showBar: false,
    },
    {
      label: '(T)KO Record',
      v1: pickStat(f1, ['ko_record', 'koRecord', 'tkoRecord', 'tko_record', 'ko_wins']),
      v2: pickStat(f2, ['ko_record', 'koRecord', 'tkoRecord', 'tko_record', 'ko_wins']),
      n1: parseNumeric(pickStat(f1, ['ko_record', 'koRecord', 'tkoRecord', 'tko_record', 'ko_wins'])),
      n2: parseNumeric(pickStat(f2, ['ko_record', 'koRecord', 'tkoRecord', 'tko_record', 'ko_wins'])),
    },
    {
      label: 'Sub Record',
      v1: pickStat(f1, ['sub_record', 'subRecord', 'submissionRecord', 'sub_wins']),
      v2: pickStat(f2, ['sub_record', 'subRecord', 'submissionRecord', 'sub_wins']),
      n1: parseNumeric(pickStat(f1, ['sub_record', 'subRecord', 'submissionRecord', 'sub_wins'])),
      n2: parseNumeric(pickStat(f2, ['sub_record', 'subRecord', 'submissionRecord', 'sub_wins'])),
    },
  ];

  const skillDefs = [
    { key: 'slpm', altKeys: ['slpm', 'SLpM'], label: 'SLpM', format: formatRate, higherIsBetter: true },
    { key: 'str_acc', altKeys: ['str_acc', 'strAcc', 'strikeAccuracy'], label: 'Strike Acc', format: formatPercent, higherIsBetter: true },
    { key: 'sapm', altKeys: ['sapm', 'SApM'], label: 'SApM', format: formatRate, higherIsBetter: false },
    { key: 'str_def', altKeys: ['str_def', 'strDef', 'strikeDefense'], label: 'Strike Def', format: formatPercent, higherIsBetter: true },
    { key: 'td_avg', altKeys: ['td_avg', 'tdAvg', 'takedownAvg'], label: 'TD Avg / 15m', format: formatRate, higherIsBetter: true },
    { key: 'td_acc', altKeys: ['td_acc', 'tdAcc', 'takedownAccuracy'], label: 'TD Acc', format: formatPercent, higherIsBetter: true },
    { key: 'td_def', altKeys: ['td_def', 'tdDef', 'takedownDefense'], label: 'TD Def', format: formatPercent, higherIsBetter: true },
    { key: 'sub_avg', altKeys: ['sub_avg', 'subAvg', 'submissionAvg'], label: 'Sub Avg / 15m', format: formatRate, higherIsBetter: true },
  ];

  const skillRows = skillDefs
    .map((def) => {
      const compEntry = statsComp[def.key];
      const raw1 = compEntry?.fighter1 ?? pickStat(f1, def.altKeys);
      const raw2 = compEntry?.fighter2 ?? pickStat(f2, def.altKeys);
      const n1 = parseNumeric(raw1);
      const n2 = parseNumeric(raw2);
      return {
        label: def.label,
        v1: def.format(raw1),
        v2: def.format(raw2),
        n1: n1 !== null && def.format === formatPercent && n1 <= 1 ? n1 * 100 : n1,
        n2: n2 !== null && def.format === formatPercent && n2 <= 1 ? n2 * 100 : n2,
        higherIsBetter: def.higherIsBetter,
      };
    })
    .filter((row) => row.v1 !== '—' || row.v2 !== '—');

  return (
    <div
      className="ufc-center-modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="ufc-center-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ufc-matchup-modal-title"
      >
        {/* Top Context Bar */}
        <div className="ufc-center-modal-topbar">
          <div className="ufc-center-modal-context">
            <span className="ufc-center-modal-wc">{bout?.weightClass || 'UFC Bout'}</span>
            <span className="ufc-center-modal-sep" aria-hidden="true">·</span>
            <span className="ufc-center-mono">{roundsLabel}</span>
            {event?.name && (
              <>
                <span className="ufc-center-modal-sep" aria-hidden="true">·</span>
                <span className="ufc-center-modal-ev">{event.name}</span>
              </>
            )}
            {event?.status && (
              <span className={`ufc-center-status-badge compact status-${String(event.status).toLowerCase()}`}>
                {event.status}
              </span>
            )}
          </div>

          <button
            type="button"
            className="ufc-center-modal-close"
            onClick={onClose}
            aria-label="Close matchup inspector"
          >
            <CloseIcon />
          </button>
        </div>

        {/* Fighters Header */}
        <div className="ufc-center-modal-fighters">
          <div className="ufc-center-modal-corner is-red">
            <ModalFighterAvatar fighter={f1} fallbackFighter={f1Base} corner="red" />
            <div className="ufc-center-modal-finfo">
              <span className="ufc-center-corner-label is-red">Red Corner</span>
              <div className="ufc-center-modal-name-row">
                <h2 id="ufc-matchup-modal-title" className="ufc-center-modal-fname">
                  {f1?.name || f1Name}
                </h2>
                {f1CirData && (
                  <RatingBadge
                    ratingData={f1CirData}
                    playerName={f1?.name || f1Name}
                    lastDelta={f1LiveKey ? lastDeltas?.[f1LiveKey] : undefined}
                    sport="ufc"
                    size="sm"
                  />
                )}
              </div>
              {f1?.nickname && <span className="ufc-center-modal-nick">&ldquo;{f1.nickname}&rdquo;</span>}
              <span className="ufc-center-modal-rec">{f1?.record || f1Base.record || '—'}</span>
            </div>
          </div>

          <div className="ufc-center-modal-vs-col">
            <span className="ufc-center-modal-vs">VS</span>
          </div>

          <div className="ufc-center-modal-corner is-blue">
            <ModalFighterAvatar fighter={f2} fallbackFighter={f2Base} corner="blue" />
            <div className="ufc-center-modal-finfo">
              <span className="ufc-center-corner-label is-blue">Blue Corner</span>
              <div className="ufc-center-modal-name-row">
                {f2CirData && (
                  <RatingBadge
                    ratingData={f2CirData}
                    playerName={f2?.name || f2Name}
                    lastDelta={f2LiveKey ? lastDeltas?.[f2LiveKey] : undefined}
                    sport="ufc"
                    size="sm"
                  />
                )}
                <h2 className="ufc-center-modal-fname">{f2?.name || f2Name}</h2>
              </div>
              {f2?.nickname && <span className="ufc-center-modal-nick">&ldquo;{f2.nickname}&rdquo;</span>}
              <span className="ufc-center-modal-rec">{f2?.record || f2Base.record || '—'}</span>
            </div>
          </div>
        </div>

        {/* Modal Body */}
        <div className="ufc-center-modal-body">
          {loading ? (
            <div className="ufc-center-modal-skeleton" aria-busy="true">
              {Array.from({ length: 7 }).map((_, i) => (
                <div key={i} className="ufc-center-tape-skeleton-row" />
              ))}
              <div className="ufc-center-last5-skeleton-grid">
                <div className="ufc-center-last5-skeleton-box" />
                <div className="ufc-center-last5-skeleton-box" />
              </div>
            </div>
          ) : (
            <>
              {fetchError && (
                <div className="ufc-center-modal-notice">
                  Detailed Tale of the Tape metrics are unavailable for this bout right now. Showing available bout data.
                </div>
              )}

              {/* Fight Statistics (Live / Completed Bouts) */}
              <div className="ufc-center-fight-stats-section">
                <div className="ufc-center-tape-header">
                  <h3>Fight Statistics</h3>
                  <div className="ufc-center-legend">
                    <span className="ufc-center-legend-item is-red">{f1?.name || f1Name}</span>
                    <span className="ufc-center-legend-item is-blue">{f2?.name || f2Name}</span>
                  </div>
                </div>

                {fightStatsLoading ? (
                  <div className="ufc-center-modal-skeleton" aria-busy="true">
                    {Array.from({ length: 4 }).map((_, i) => (
                      <div key={i} className="ufc-center-tape-skeleton-row" />
                    ))}
                  </div>
                ) : hasFightStats ? (
                  <>
                    <div className="ufc-center-tape-table">
                      {fightStatsRows.overview.map((row) => (
                        <TapeRow
                          key={row.label}
                          label={row.label}
                          v1={row.v1}
                          v2={row.v2}
                          n1={row.n1}
                          n2={row.n2}
                          higherIsBetter
                          showBar
                        />
                      ))}
                    </div>

                    {fightStatsRows.targets.length > 0 && (
                      <>
                        <div className="ufc-center-tape-subhead">Sig. Strikes by Target</div>
                        <div className="ufc-center-tape-table">
                          {fightStatsRows.targets.map((row) => (
                            <TapeRow
                              key={row.label}
                              label={row.label}
                              v1={row.v1}
                              v2={row.v2}
                              n1={row.n1}
                              n2={row.n2}
                              higherIsBetter
                              showBar
                            />
                          ))}
                        </div>
                      </>
                    )}

                    {fightStatsRows.positions.length > 0 && (
                      <>
                        <div className="ufc-center-tape-subhead">Sig. Strikes by Position</div>
                        <div className="ufc-center-tape-table">
                          {fightStatsRows.positions.map((row) => (
                            <TapeRow
                              key={row.label}
                              label={row.label}
                              v1={row.v1}
                              v2={row.v2}
                              n1={row.n1}
                              n2={row.n2}
                              higherIsBetter
                              showBar
                            />
                          ))}
                        </div>
                      </>
                    )}
                  </>
                ) : (
                  <div className="ufc-center-fight-stats-empty">
                    {shouldFetchFightStats
                      ? 'Official fight statistics are not available for this bout yet.'
                      : 'Fight statistics will be available once this bout begins.'}
                  </div>
                )}
              </div>

              {/* Tale of the Tape */}
              <div className="ufc-center-tape-section">
                <div className="ufc-center-tape-header">
                  <h3>Tale of the Tape</h3>
                  <div className="ufc-center-legend">
                    <span className="ufc-center-legend-item is-red">{f1?.name || f1Name}</span>
                    <span className="ufc-center-legend-item is-blue">{f2?.name || f2Name}</span>
                  </div>
                </div>

                <div className="ufc-center-tape-table">
                  {physicalRows.map((row) => (
                    <TapeRow
                      key={row.label}
                      label={row.label}
                      v1={row.v1}
                      v2={row.v2}
                      n1={row.n1}
                      n2={row.n2}
                      higherIsBetter={row.higherIsBetter !== false}
                      showBar={row.showBar !== false}
                    />
                  ))}
                </div>

                {skillRows.length > 0 && (
                  <>
                    <div className="ufc-center-tape-subhead">Striking &amp; Grappling Metrics</div>
                    <div className="ufc-center-tape-table">
                      {skillRows.map((row) => (
                        <TapeRow
                          key={row.label}
                          label={row.label}
                          v1={row.v1}
                          v2={row.v2}
                          n1={row.n1}
                          n2={row.n2}
                          higherIsBetter={row.higherIsBetter}
                          showBar
                        />
                      ))}
                    </div>
                  </>
                )}
              </div>

              {/* Last 5 Fights */}
              <div className="ufc-center-last5-section">
                <h3 className="ufc-center-last5-heading">Recent Form — Last 5 Fights</h3>
                <div className="ufc-center-last5-grid">
                  <LastFiveColumn fighterName={f1?.name || f1Name} fights={f1Last5} corner="red" />
                  <LastFiveColumn fighterName={f2?.name || f2Name} fights={f2Last5} corner="blue" />
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default UFCMatchupModal;
