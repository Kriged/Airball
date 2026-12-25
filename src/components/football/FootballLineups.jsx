import { useState, useEffect, useCallback, useRef } from 'react';
import { RatingBadge, mergeRosterRatings } from '../../features/ratings';
import { shortenPlayerName, getPlayerInitials } from '../../utils/playerName';
import {
  cachedFetch,
  seedCachedFetch,
  prefetchCachedFetch,
  isCachedFresh,
  isFinalStatus,
  LIVE_TTL_MS,
  FINAL_TTL_MS,
  UPCOMING_TTL_MS,
} from '../../utils/cache';
import { layoutLineupOnPitch } from './footballFormation';
import {
  resolveMatchKitColors,
  getContrastTextColor,
  getKitBorderColor,
  isLightColor,
} from './kitColors';
import FootballCrest from './FootballCrest';

function getPosClass(pos) {
  const p = String(pos || '').toUpperCase();
  if (p === 'SUB' || p === 'SUBSTITUTE') return 'pos-sub';
  if (p.includes('GK') || p === 'G') return 'pos-gk';
  if (p.includes('DEF') || p.includes('CB') || p.includes('LB') || p.includes('RB') || p === 'D' || p.includes('WB')) return 'pos-def';
  if (p.includes('MID') || p.includes('CM') || p.includes('DM') || p.includes('AM') || p.includes('LM') || p.includes('RM') || p === 'M') return 'pos-mid';
  if (p.includes('FWD') || p.includes('ST') || p.includes('CF') || p.includes('LW') || p.includes('RW') || p === 'F') return 'pos-fwd';
  return '';
}

function normalizePosLabel(pos) {
  const p = String(pos || '').toUpperCase();
  if (!p || p === 'SUB' || p === 'SUBSTITUTE') return 'SUB';
  if (p.includes('GK') || p === 'G') return 'GK';
  if (p.includes('DEF') || p.includes('CB') || p.includes('LB') || p.includes('RB') || p.includes('WB') || p === 'D') return 'DEF';
  if (p.includes('FWD') || p.includes('ST') || p.includes('CF') || p.includes('LW') || p.includes('RW') || p === 'F') return 'FWD';
  return 'MID';
}

function extractSideLineup(lineups, side) {
  const raw = lineups?.[side];
  if (!raw) return { starting: [], bench: [], formation: '' };

  if (Array.isArray(raw)) {
    const starting = raw.filter((p) => p?.isStarter !== false && p?.starter !== false);
    const bench = raw.filter((p) => p?.isStarter === false || p?.starter === false);
    return { starting, bench, formation: '' };
  }

  return {
    starting: Array.isArray(raw.starting)
      ? raw.starting
      : Array.isArray(raw.startingXI)
        ? raw.startingXI
        : Array.isArray(raw.starters)
          ? raw.starters
          : [],
    bench: Array.isArray(raw.bench)
      ? raw.bench
      : Array.isArray(raw.substitutes)
        ? raw.substitutes
        : [],
    formation: raw.formation || '',
  };
}

function isUpcomingGameStatus(status) {
  const s = String(status || '').toUpperCase();
  return s === 'UPCOMING' || s === 'SCHEDULED' || s === 'PRE' || s === 'TIMED';
}

function hasPlayableRating(player) {
  const participated = player?.has_participated ?? player?.hasParticipated;
  if (participated === false) return false;
  return player?.rating !== null && player?.rating !== undefined && player?.rating !== '';
}

function formatSubMinute(raw) {
  if (raw === undefined || raw === null || raw === '') return '';
  const str = String(raw).trim();
  return str.endsWith("'") ? str : `${str}'`;
}

function parseSubMinuteSort(raw) {
  const match = String(raw || '').match(/^(\d+)(?:\+(\d+))?/);
  if (!match) return Number.MAX_SAFE_INTEGER;
  return Number(match[1]) + Number(match[2] || 0) * 0.01;
}

function normName(value) {
  return String(value || '').trim().toLowerCase();
}

function resolveSubPartnerName(partner) {
  if (!partner) return '';
  if (typeof partner === 'string') return partner.trim();
  return String(partner.name || partner.displayName || '').trim();
}

function extractSubEventsForSide(events, side) {
  if (!Array.isArray(events)) return [];
  const subs = [];
  for (const ev of events) {
    if (!ev || String(ev.type || '').toLowerCase() !== 'substitution') continue;
    const evTeam = String(ev.team || '').toLowerCase();
    if (evTeam && evTeam !== side) continue;
    const min = ev.minute != null && ev.minute !== ''
      ? `${ev.minute}${ev.addedTime ? `+${ev.addedTime}` : ''}'`
      : '';
    // Support explicit playerIn/playerOut first, then fall back to detail/player/assist text.
    let playerIn = ev.playerIn || '';
    let playerInId = ev.playerInId || '';
    let playerOut = ev.playerOut || '';
    let playerOutId = ev.playerOutId || '';
    if (!playerIn && !playerOut) {
      const detail = String(ev.detail || ev.description || '');
      const replacesMatch = detail.match(/([^.,]+?)\s+(?:replaces|on for)\s+([^.,]+)/i);
      if (replacesMatch) {
        playerIn = replacesMatch[1].trim();
        playerOut = replacesMatch[2].trim();
      } else {
        playerIn = String(ev.player || '').trim();
        playerInId = String(ev.playerId || '').trim();
        playerOut = String(ev.assist || '').trim();
        playerOutId = String(ev.assistId || '').trim();
      }
    }
    if (playerIn || playerOut) {
      subs.push({ playerIn, playerInId, playerOut, playerOutId, minute: min });
    }
  }
  return subs;
}

function applySubMetadata(starting, bench, events, side) {
  const subEvents = extractSubEventsForSide(events, side);
  const starterById = new Map();
  const starterByName = new Map();
  for (const p of starting) {
    const pid = p.id ?? p.player_id ?? p.playerId;
    if (pid != null) starterById.set(String(pid), p);
    if (p.name) starterByName.set(normName(p.name), p);
  }

  const enrichedStarting = starting.map((p) => {
    const pid = String(p.id ?? p.player_id ?? p.playerId ?? '');
    const pName = normName(p.name || p.playerName);
    let subbedOut = Boolean(p.subbedOut);
    let subMinute = formatSubMinute(p.subMinute);
    let subbedOutForName = resolveSubPartnerName(p.subbedOutFor);

    const matchedEv = subEvents.find(
      (ev) => (pid && ev.playerOutId === pid) || (pName && normName(ev.playerOut) === pName),
    );
    if (matchedEv) {
      subbedOut = true;
      if (!subMinute && matchedEv.minute) subMinute = matchedEv.minute;
      if (!subbedOutForName && matchedEv.playerIn) subbedOutForName = matchedEv.playerIn;
    }

    // Backfill from bench player's subbedInFor when starter entry is missing it.
    if (!subbedOut) {
      const partner = bench.find((bp) => {
        const target = bp.subbedInFor;
        if (!target) return false;
        return (pid && String(target.id || '') === pid) || (pName && normName(target.name) === pName);
      });
      if (partner) {
        subbedOut = true;
        if (!subMinute && partner.subMinute) subMinute = formatSubMinute(partner.subMinute);
        if (!subbedOutForName) subbedOutForName = partner.name || '';
      }
    }

    return {
      ...p,
      _sub: { subbedOut, subMinute, partnerName: subbedOutForName },
    };
  });

  const enrichedBench = bench.map((p) => {
    const pid = String(p.id ?? p.player_id ?? p.playerId ?? '');
    const pName = normName(p.name || p.playerName);
    let subbedIn = Boolean(p.subbedIn);
    let subMinute = formatSubMinute(p.subMinute);
    let subbedInForName = resolveSubPartnerName(p.subbedInFor);

    const matchedEv = subEvents.find(
      (ev) => (pid && ev.playerInId === pid) || (pName && normName(ev.playerIn) === pName),
    );
    if (matchedEv) {
      subbedIn = true;
      if (!subMinute && matchedEv.minute) subMinute = matchedEv.minute;
      if (!subbedInForName && matchedEv.playerOut) subbedInForName = matchedEv.playerOut;
    }

    if (!subbedIn) {
      const partner = starting.find((sp) => {
        const target = sp.subbedOutFor;
        if (!target) return false;
        return (pid && String(target.id || '') === pid) || (pName && normName(target.name) === pName);
      });
      if (partner) {
        subbedIn = true;
        if (!subMinute && partner.subMinute) subMinute = formatSubMinute(partner.subMinute);
        if (!subbedInForName) subbedInForName = partner.name || '';
      }
    }

    if (subbedInForName && !subbedIn) subbedIn = true;
    const starterMatch = subbedInForName
      ? starterByName.get(normName(subbedInForName))
      : null;
    const partnerById = p.subbedInFor?.id ? starterById.get(String(p.subbedInFor.id)) : null;
    const finalPartnerName = subbedInForName || partnerById?.name || starterMatch?.name || '';

    return {
      ...p,
      _sub: { subbedIn, subMinute, partnerName: finalPartnerName },
    };
  });

  // Sort substitutes who came on first (by minute ascending), unused subs below.
  const sortedBench = [...enrichedBench].sort((a, b) => {
    const aIn = a._sub.subbedIn ? 0 : 1;
    const bIn = b._sub.subbedIn ? 0 : 1;
    if (aIn !== bIn) return aIn - bIn;
    if (aIn === 0) {
      return parseSubMinuteSort(a._sub.subMinute) - parseSubMinuteSort(b._sub.subMinute);
    }
    return 0;
  });

  return {
    starting: enrichedStarting,
    bench: sortedBench,
    usedSubsCount: sortedBench.filter((p) => p._sub.subbedIn).length,
  };
}

function SubArrowUpIcon() {
  return (
    <svg
      className="fb-sub-arrow-icon is-in"
      width="11"
      height="11"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <line x1="12" y1="19" x2="12" y2="5" />
      <polyline points="5 12 12 5 19 12" />
    </svg>
  );
}

function SubArrowDownIcon() {
  return (
    <svg
      className="fb-sub-arrow-icon is-out"
      width="10"
      height="10"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <line x1="12" y1="5" x2="12" y2="19" />
      <polyline points="19 12 12 19 5 12" />
    </svg>
  );
}

function buildPlayerStatsUrl(gameId, player) {
  if (!gameId || !String(gameId).toLowerCase().startsWith('espn-')) return null;
  const pid = player?.id ?? player?.player_id ?? player?.playerId;
  if (!pid) return null;
  const p = String(pid).trim();
  if (!p.toLowerCase().startsWith('espn-p-') && !/^\d+$/.test(p)) return null;
  const base = `/api/football/games/${encodeURIComponent(String(gameId).trim())}/players/${encodeURIComponent(p)}/stats`;
  const tid = String(player?.team_id ?? player?.teamId ?? '').trim();
  return /^\d+$/.test(tid) ? `${base}?team_id=${encodeURIComponent(tid)}` : base;
}

function PitchPlayerNode({ node, teamName, teamColor, teamAltColor, lastDelta, onSelectPlayer, onPrefetchPlayer }) {
  const { player, x, y, posLabel } = node;
  const pid = player.id ?? player.player_id ?? player.playerId;
  const fullName = player.name || player.playerName || 'Player';
  const displayName = shortenPlayerName(fullName, 12);
  const photoUrl = player.photo || player.image || player.headshot || '';
  const jersey = player.number ?? player.num ?? player.jersey ?? player.shirtNumber ?? '';
  const badgeText = jersey !== '' && jersey !== null && jersey !== undefined ? String(jersey) : getPlayerInitials(fullName);
  const isGk = posLabel === 'GK';
  const goals = Number(player.goals ?? player.g ?? 0);
  const assists = Number(player.assists ?? player.a ?? 0);
  const yellowCards = Number(player.yellowCards ?? player.yellow ?? (player.yellowCard ? 1 : 0));
  const redCards = Number(player.redCards ?? player.red ?? (player.redCard ? 1 : 0));
  const hasEvents = goals > 0 || assists > 0 || yellowCards > 0 || redCards > 0;
  const showRating = hasPlayableRating(player);
  const badgeBg = isGk ? '#1f2937' : (teamColor || '#0d2b1c');
  const badgeBorder = isGk ? '#facc15' : getKitBorderColor(badgeBg, teamAltColor);
  const badgeTextColor = isGk ? '#ffffff' : getContrastTextColor(badgeBg);
  const badgeTextShadow = !isGk && isLightColor(badgeBg) ? 'none' : undefined;

  const subInfo = player._sub || {};
  const subTitleSuffix = subInfo.subbedOut
    ? ` · Subbed off${subInfo.subMinute ? ` ${subInfo.subMinute}` : ''}${subInfo.partnerName ? ` for ${subInfo.partnerName}` : ''}`
    : '';
  const titleText = `${fullName}${posLabel ? ` (${posLabel})` : ''}${subTitleSuffix}`;

  return (
    <div
      role="button"
      tabIndex={0}
      className="fb-lineup-pitch-node"
      style={{ left: `${x}%`, top: `${y}%` }}
      title={titleText}
      aria-label={titleText}
      onClick={() => onSelectPlayer?.(player, teamName)}
      onMouseEnter={() => onPrefetchPlayer?.(player)}
      onFocus={() => onPrefetchPlayer?.(player)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelectPlayer?.(player, teamName);
        }
      }}
    >
      <div className="fb-lineup-pitch-avatar-wrap">
        <div
          className={`fb-lineup-pitch-avatar ${isGk ? 'is-gk' : ''}`}
          style={{
            background: badgeBg,
            borderColor: badgeBorder,
            color: badgeTextColor,
            textShadow: badgeTextShadow,
          }}
        >
          {photoUrl ? (
            <img src={photoUrl} alt={fullName} className="fb-lineup-pitch-avatar-img" loading="lazy" />
          ) : (
            <span>{badgeText}</span>
          )}
        </div>

        {showRating && (
          <div className="fb-lineup-pitch-rating">
            <RatingBadge
              ratingData={player}
              playerName={fullName}
              lastDelta={pid != null ? lastDelta : undefined}
              sport="football"
              size="sm"
            />
          </div>
        )}

        {hasEvents && (
          <div className="fb-lineup-pitch-events" aria-label="Player match events">
            {goals > 0 && (
              <span className="fb-pitch-ev-pill is-goal" title={`${goals} goal${goals > 1 ? 's' : ''}`}>
                {goals > 1 ? `${goals}G` : 'G'}
              </span>
            )}
            {assists > 0 && (
              <span className="fb-pitch-ev-pill is-assist" title={`${assists} assist${assists > 1 ? 's' : ''}`}>
                {assists > 1 ? `${assists}A` : 'A'}
              </span>
            )}
            {yellowCards > 0 && (
              <span className="fb-pitch-ev-card is-yellow" title={`${yellowCards} yellow card${yellowCards > 1 ? 's' : ''}`} />
            )}
            {redCards > 0 && (
              <span className="fb-pitch-ev-card is-red" title="Red card" />
            )}
          </div>
        )}

        {subInfo.subbedOut && (
          <div
            className="fb-lineup-pitch-sub-out"
            aria-label={`Substituted off${subInfo.subMinute ? ` at ${subInfo.subMinute}` : ''}${subInfo.partnerName ? ` for ${subInfo.partnerName}` : ''}`}
          >
            <SubArrowDownIcon />
            {subInfo.subMinute && <span>{subInfo.subMinute}</span>}
          </div>
        )}
      </div>

      <span className="fb-lineup-pitch-name">{displayName}</span>
      {posLabel && <span className="fb-lineup-pitch-pos">{posLabel}</span>}
    </div>
  );
}

function BenchPlayerRow({ player, teamName, lastDelta, onSelectPlayer, onPrefetchPlayer, isUpcoming }) {
  const posRaw = player.detailedPosition || player.detailedPos || player.pos || player.position || 'SUB';
  const posBadge = normalizePosLabel(posRaw);
  const posCls = getPosClass(posRaw);
  const jersey = player.number ?? player.num ?? player.jersey ?? player.shirtNumber ?? '—';
  const goals = Number(player.goals ?? player.g ?? 0);
  const assists = Number(player.assists ?? player.a ?? 0);
  const yellowCards = Number(player.yellowCards ?? player.yellow ?? (player.yellowCard ? 1 : 0));
  const redCards = Number(player.redCards ?? player.red ?? (player.redCard ? 1 : 0));
  const minutes = player.minutesPlayed ?? player.minutes_played ?? player.minutes ?? player.min;
  const subInfo = player._sub || {};
  const isSubbedIn = Boolean(subInfo.subbedIn);
  const showRating = hasPlayableRating(player);

  const hasTags = goals > 0 || assists > 0 || yellowCards > 0 || redCards > 0;
  const subForShort = subInfo.partnerName ? shortenPlayerName(subInfo.partnerName, 14) : '';

  return (
    <div
      role="button"
      tabIndex={0}
      className={`fb-lineup-row ${isSubbedIn ? 'is-subbed-in' : ''}`}
      onClick={() => onSelectPlayer?.(player, teamName)}
      onMouseEnter={() => onPrefetchPlayer?.(player)}
      onFocus={() => onPrefetchPlayer?.(player)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelectPlayer?.(player, teamName);
        }
      }}
    >
      <div className="fb-lineup-player-left">
        <span className="fb-jersey-num">{jersey}</span>
        <span className={`fb-pos-badge ${posCls}`}>{posBadge}</span>
        <div className="fb-lineup-name-wrap">
          <div className="fb-lineup-name-line">
            <span className="fb-lineup-name">{player.name || player.playerName || 'Player'}</span>
            {isSubbedIn && (
              <span
                className="fb-sub-in-badge"
                title={`Substituted on${subInfo.subMinute ? ` at ${subInfo.subMinute}` : ''}${subInfo.partnerName ? ` for ${subInfo.partnerName}` : ''}`}
                aria-label={`Substituted on${subInfo.subMinute ? ` at ${subInfo.subMinute}` : ''}${subInfo.partnerName ? ` for ${subInfo.partnerName}` : ''}`}
              >
                <SubArrowUpIcon />
                {subInfo.subMinute && <span>{subInfo.subMinute}</span>}
              </span>
            )}
          </div>
          {(isSubbedIn && subForShort) || hasTags ? (
            <span className="fb-lineup-tags">
              {isSubbedIn && subForShort && (
                <span className="fb-sub-partner-text">for {subForShort}</span>
              )}
              {goals > 0 && <span className="fb-event-tag is-goal">{goals > 1 ? `${goals}G` : 'G'}</span>}
              {assists > 0 && <span className="fb-event-tag is-assist">{assists > 1 ? `${assists}A` : 'A'}</span>}
              {yellowCards > 0 && <span className="fb-event-tag is-yellow">{yellowCards > 1 ? `${yellowCards}YC` : 'YC'}</span>}
              {redCards > 0 && <span className="fb-event-tag is-red">RC</span>}
            </span>
          ) : null}
        </div>
      </div>

      <div className="fb-lineup-right">
        {!isSubbedIn && !isUpcoming && (minutes === undefined || minutes === null || minutes === '') ? (
          <span className="fb-lineup-unused">Unused</span>
        ) : (
          minutes !== undefined && minutes !== null && minutes !== '' && (
            <span className="fb-lineup-mins">{formatSubMinute(minutes)}</span>
          )
        )}
        {showRating && (
          <RatingBadge
            ratingData={player}
            playerName={player.name || player.playerName || ''}
            lastDelta={lastDelta}
            sport="football"
            size="sm"
          />
        )}
      </div>
    </div>
  );
}

/**
 * Football lineups component with Home/Away toggle, tactical formation pitch
 * for the Starting XI (shortened names in their respective positions and
 * sub-off indicators), Bench substitutes with sub-in arrow and replaced player,
 * event badges, and live CIR RatingBadges.
 */
function FootballLineups({
  game,
  lineups,
  liveRatings = {},
  lastDeltas = {},
  onSelectPlayer,
  loading = false,
}) {
  const [activeSide, setActiveSide] = useState('home');

  const source = lineups ?? game?.lineups ?? {};
  const homeName = game?.homeTeam?.name || game?.home || 'Home';
  const awayName = game?.awayTeam?.name || game?.away || 'Away';
  const homeAbbr = game?.homeTeam?.abbr || game?.homeAbbr || homeName.slice(0, 3).toUpperCase();
  const awayAbbr = game?.awayTeam?.abbr || game?.awayAbbr || awayName.slice(0, 3).toUpperCase();
  const homeColor = game?.homeTeam?.color || game?.homeColor || '';
  const awayColor = game?.awayTeam?.color || game?.awayColor || '';
  const kitColors = resolveMatchKitColors(game);

  const sideData = extractSideLineup(source, activeSide);
  const activeTeamName = activeSide === 'home' ? homeName : awayName;
  const activeTeamColor = activeSide === 'home' ? kitColors.home : kitColors.away;
  const activeTeamAltColor = activeSide === 'home' ? kitColors.homeAlt : kitColors.awayAlt;

  const rawStarting = mergeRosterRatings(sideData.starting, liveRatings);
  const rawBench = mergeRosterRatings(sideData.bench, liveRatings);
  const { starting, bench, usedSubsCount } = applySubMetadata(
    rawStarting,
    rawBench,
    game?.events ?? game?.timeline ?? [],
    activeSide,
  );
  const hasAny = starting.length > 0 || bench.length > 0;
  const isUpcoming = isUpcomingGameStatus(game?.status);
  const isAnnouncedOnly = hasAny && isUpcoming;
  const gameId = game?.id || '';
  const isFinal = isFinalStatus(game?.status);
  const isLive = !isUpcoming && !isFinal;
  const statsTtlMs = isFinal ? FINAL_TTL_MS : (isLive ? LIVE_TTL_MS : UPCOMING_TTL_MS);
  const warmedBatchesRef = useRef(new Set());

  const handlePrefetchPlayer = useCallback((player) => {
    if (isUpcoming || !gameId || !player) return;
    const url = buildPlayerStatsUrl(gameId, player);
    if (!url) return;
    prefetchCachedFetch(url, { ttlMs: statsTtlMs });
  }, [isUpcoming, gameId, statsTtlMs]);

  // Prewarm active team's Starting XI + subbed-in players in one parallel backend call
  // so clicking any player opens their full 146-stat modal instantaneously.
  useEffect(() => {
    if (isUpcoming || !gameId || !String(gameId).toLowerCase().startsWith('espn-')) return undefined;
    const teamId = String(
      starting[0]?.team_id
      ?? starting[0]?.teamId
      ?? (activeSide === 'home' ? game?.homeId : game?.awayId)
      ?? '',
    ).trim();
    if (!/^\d+$/.test(teamId)) return undefined;

    const batchKey = `${gameId}:${teamId}`;
    if (warmedBatchesRef.current.has(batchKey)) return undefined;

    const targets = [...starting, ...bench.filter((p) => p?._sub?.subbedIn)];
    const missingIds = [];
    for (const p of targets) {
      const url = buildPlayerStatsUrl(gameId, p);
      if (!url || isCachedFresh(url, statsTtlMs)) continue;
      const pid = String(p.id ?? p.player_id ?? p.playerId ?? '').trim();
      if (pid && !missingIds.includes(pid)) missingIds.push(pid);
    }
    if (missingIds.length === 0) {
      warmedBatchesRef.current.add(batchKey);
      return undefined;
    }

    warmedBatchesRef.current.add(batchKey);
    const controller = new AbortController();
    let cancelled = false;
    const batchUrl = `/api/football/games/${encodeURIComponent(gameId)}/players/stats?team_id=${encodeURIComponent(teamId)}&ids=${encodeURIComponent(missingIds.join(','))}`;

    cachedFetch(batchUrl, {
      ttlMs: statsTtlMs,
      persist: false,
      signal: controller.signal,
    })
      .then((batch) => {
        if (cancelled || !batch || typeof batch.players !== 'object') return;
        for (const [pid, payload] of Object.entries(batch.players)) {
          if (!payload || !Array.isArray(payload.categories)) continue;
          const singleUrl = `/api/football/games/${encodeURIComponent(gameId)}/players/${encodeURIComponent(pid)}/stats?team_id=${encodeURIComponent(teamId)}`;
          seedCachedFetch(singleUrl, payload, { persist: false });
        }
      })
      .catch(() => {
        if (!cancelled) warmedBatchesRef.current.delete(batchKey);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [isUpcoming, gameId, activeSide, game?.homeId, game?.awayId, starting, bench, statsTtlMs]);

  const pitchLayout = layoutLineupOnPitch(starting, sideData.formation);
  const displayFormation = sideData.formation || pitchLayout.formation;

  return (
    <section className="fb-card" aria-label="Match lineups and CIR ratings">
      <div className="fb-card-padded" style={{ paddingBottom: 0 }}>
        <div className="fb-card-header">
          <h3 className="fb-card-title">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
              <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
              <circle cx="9" cy="7" r="4" />
              <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
              <path d="M16 3.13a4 4 0 0 1 0 7.75" />
            </svg>
            <span>Lineups &amp; Ratings</span>
          </h3>
          <div className="fb-lineup-meta-badges">
            {isAnnouncedOnly && (
              <span className="fb-lineup-announced-badge">Announced</span>
            )}
            {displayFormation && (
              <span className="fb-lineup-formation">{displayFormation}</span>
            )}
          </div>
        </div>

        <div className="fb-lineup-toggle" role="tablist" aria-label="Select team lineup">
          <button
            type="button"
            role="tab"
            aria-selected={activeSide === 'home'}
            className={`fb-lineup-toggle-btn ${activeSide === 'home' ? 'is-active' : ''}`}
            onClick={() => setActiveSide('home')}
          >
            <FootballCrest abbr={homeAbbr} name={homeName} color={homeColor} size="sm" />
            <span className="fb-lineup-toggle-name">{homeName}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeSide === 'away'}
            className={`fb-lineup-toggle-btn ${activeSide === 'away' ? 'is-active' : ''}`}
            onClick={() => setActiveSide('away')}
          >
            <FootballCrest abbr={awayAbbr} name={awayName} color={awayColor} size="sm" />
            <span className="fb-lineup-toggle-name">{awayName}</span>
          </button>
        </div>
      </div>

      {loading && !hasAny ? (
        <div className="fb-card-padded">
          <div className="fb-skeleton-block" style={{ height: 380, borderRadius: 12 }} />
        </div>
      ) : !hasAny ? (
        <div className="fb-empty-state">
          <h3>Lineups Not Announced</h3>
          <p>Starting XI and substitute ratings will appear on the pitch once confirmed.</p>
        </div>
      ) : (
        <div>
          <div className="fb-lineup-section-title">
            <span>Starting XI ({starting.length})</span>
            {displayFormation && (
              <span className="fb-lineup-section-formation">{displayFormation}</span>
            )}
          </div>

          {starting.length > 0 && (
            <div className="fb-lineup-pitch-stage">
              <div
                className="fb-lineup-pitch-wrap"
                role="group"
                aria-label={`${activeTeamName} starting lineup pitch${displayFormation ? ` (${displayFormation})` : ''}`}
                data-formation={displayFormation || undefined}
              >
                <svg
                  className="fb-pitch-svg"
                  viewBox="0 0 320 420"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <rect x="8" y="8" width="304" height="404" rx="4" fill="none" stroke="rgba(255,255,255,0.88)" strokeWidth="2.2" />
                  <line x1="8" y1="210" x2="312" y2="210" stroke="rgba(255,255,255,0.82)" strokeWidth="1.8" />
                  <circle cx="160" cy="210" r="42" fill="none" stroke="rgba(255,255,255,0.82)" strokeWidth="1.8" />
                  <circle cx="160" cy="210" r="3" fill="rgba(255,255,255,0.9)" />
                  <rect x="74" y="8" width="172" height="68" fill="none" stroke="rgba(255,255,255,0.82)" strokeWidth="1.8" />
                  <rect x="116" y="8" width="88" height="24" fill="none" stroke="rgba(255,255,255,0.82)" strokeWidth="1.6" />
                  <circle cx="160" cy="54" r="2.5" fill="rgba(255,255,255,0.9)" />
                  <path d="M126 76 A38 38 0 0 0 194 76" fill="none" stroke="rgba(255,255,255,0.8)" strokeWidth="1.6" />
                  <rect x="74" y="344" width="172" height="68" fill="none" stroke="rgba(255,255,255,0.82)" strokeWidth="1.8" />
                  <rect x="116" y="388" width="88" height="24" fill="none" stroke="rgba(255,255,255,0.82)" strokeWidth="1.6" />
                  <circle cx="160" cy="366" r="2.5" fill="rgba(255,255,255,0.9)" />
                  <path d="M126 344 A38 38 0 0 1 194 344" fill="none" stroke="rgba(255,255,255,0.8)" strokeWidth="1.6" />
                  <path d="M8 20 A12 12 0 0 0 20 8" fill="none" stroke="rgba(255,255,255,0.72)" strokeWidth="1.4" />
                  <path d="M300 8 A12 12 0 0 0 312 20" fill="none" stroke="rgba(255,255,255,0.72)" strokeWidth="1.4" />
                  <path d="M8 400 A12 12 0 0 1 20 412" fill="none" stroke="rgba(255,255,255,0.72)" strokeWidth="1.4" />
                  <path d="M300 412 A12 12 0 0 1 312 400" fill="none" stroke="rgba(255,255,255,0.72)" strokeWidth="1.4" />
                </svg>

                {pitchLayout.nodes.map((node) => {
                  const pid = node.player.id ?? node.player.player_id ?? node.player.playerId;
                  return (
                    <PitchPlayerNode
                      key={node.key}
                      node={node}
                      teamName={activeTeamName}
                      teamColor={activeTeamColor}
                      teamAltColor={activeTeamAltColor}
                      lastDelta={pid != null ? lastDeltas?.[pid] : undefined}
                      onSelectPlayer={onSelectPlayer}
                      onPrefetchPlayer={handlePrefetchPlayer}
                    />
                  );
                })}
              </div>
            </div>
          )}

          {bench.length > 0 && (
            <>
              <div className="fb-lineup-section-title">
                <span>Bench ({bench.length})</span>
                {usedSubsCount > 0 && (
                  <span className="fb-lineup-section-subs">
                    <SubArrowUpIcon />
                    <span>{usedSubsCount} Sub{usedSubsCount === 1 ? '' : 's'} Used</span>
                  </span>
                )}
              </div>
              <div className="fb-lineup-list fb-lineup-bench-grid">
                {bench.map((player, idx) => {
                  const pid = player.id ?? player.player_id ?? player.playerId;
                  return (
                    <BenchPlayerRow
                      key={pid ?? `bn-${idx}`}
                      player={player}
                      teamName={activeTeamName}
                      lastDelta={pid != null ? lastDeltas?.[pid] : undefined}
                      onSelectPlayer={onSelectPlayer}
                      onPrefetchPlayer={handlePrefetchPlayer}
                      isUpcoming={isUpcoming}
                    />
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}

export default FootballLineups;
