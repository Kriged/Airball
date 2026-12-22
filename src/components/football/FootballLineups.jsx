import { useState } from 'react';
import { RatingBadge, mergeRosterRatings } from '../../features/ratings';
import FootballCrest from './FootballCrest';

function getPosClass(pos) {
  const p = String(pos || '').toUpperCase();
  if (p.includes('GK') || p === 'G') return 'pos-gk';
  if (p.includes('DEF') || p.includes('CB') || p.includes('LB') || p.includes('RB') || p === 'D' || p.includes('WB')) return 'pos-def';
  if (p.includes('MID') || p.includes('CM') || p.includes('DM') || p.includes('AM') || p.includes('LM') || p.includes('RM') || p === 'M') return 'pos-mid';
  if (p.includes('FWD') || p.includes('ST') || p.includes('CF') || p.includes('LW') || p.includes('RW') || p === 'F') return 'pos-fwd';
  return '';
}

function normalizePosLabel(pos) {
  const p = String(pos || '').toUpperCase();
  if (!p) return 'MID';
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

function PlayerRow({ player, teamName, lastDelta, onSelectPlayer }) {
  const posRaw = player.pos || player.position || '';
  const posBadge = normalizePosLabel(posRaw);
  const posCls = getPosClass(posRaw);
  const jersey = player.number ?? player.num ?? player.jersey ?? player.shirtNumber ?? '—';
  const goals = Number(player.goals ?? player.g ?? 0);
  const assists = Number(player.assists ?? player.a ?? 0);
  const yellowCards = Number(player.yellowCards ?? player.yellow ?? (player.yellowCard ? 1 : 0));
  const redCards = Number(player.redCards ?? player.red ?? (player.redCard ? 1 : 0));
  const minutes = player.minutesPlayed ?? player.minutes_played ?? player.minutes ?? player.min;

  const hasTags = goals > 0 || assists > 0 || yellowCards > 0 || redCards > 0;

  return (
    <div
      role="button"
      tabIndex={0}
      className="fb-lineup-row"
      onClick={() => onSelectPlayer?.(player, teamName)}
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
          <span className="fb-lineup-name">{player.name || player.playerName || 'Player'}</span>
          {hasTags && (
            <span className="fb-lineup-tags">
              {goals > 0 && <span className="fb-event-tag is-goal">{goals > 1 ? `${goals}G` : 'G'}</span>}
              {assists > 0 && <span className="fb-event-tag is-assist">{assists > 1 ? `${assists}A` : 'A'}</span>}
              {yellowCards > 0 && <span className="fb-event-tag is-yellow">{yellowCards > 1 ? `${yellowCards}YC` : 'YC'}</span>}
              {redCards > 0 && <span className="fb-event-tag is-red">RC</span>}
            </span>
          )}
        </div>
      </div>

      <div className="fb-lineup-right">
        <span className="fb-lineup-mins">
          {minutes !== undefined && minutes !== null && minutes !== ''
            ? String(minutes).endsWith("'")
              ? minutes
              : `${minutes}'`
            : '—'}
        </span>
        <RatingBadge
          ratingData={player}
          playerName={player.name || player.playerName || ''}
          lastDelta={lastDelta}
          sport="football"
          size="sm"
        />
      </div>
    </div>
  );
}

/**
 * Football lineups component with Home/Away toggle, Starting XI + Bench,
 * position badges, event tags, and live CIR RatingBadges.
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

  const sideData = extractSideLineup(source, activeSide);
  const activeTeamName = activeSide === 'home' ? homeName : awayName;

  const starting = mergeRosterRatings(sideData.starting, liveRatings);
  const bench = mergeRosterRatings(sideData.bench, liveRatings);
  const hasAny = starting.length > 0 || bench.length > 0;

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
          {sideData.formation && (
            <span className="fb-lineup-formation">{sideData.formation}</span>
          )}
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
            <span>{homeName}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeSide === 'away'}
            className={`fb-lineup-toggle-btn ${activeSide === 'away' ? 'is-active' : ''}`}
            onClick={() => setActiveSide('away')}
          >
            <FootballCrest abbr={awayAbbr} name={awayName} color={awayColor} size="sm" />
            <span>{awayName}</span>
          </button>
        </div>
      </div>

      {loading && !hasAny ? (
        <div className="fb-card-padded" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="fb-skeleton-block" style={{ height: 42 }} />
          ))}
        </div>
      ) : !hasAny ? (
        <div className="fb-empty-state">
          <h3>Lineups Not Announced</h3>
          <p>Starting XI and substitute ratings will appear here once confirmed.</p>
        </div>
      ) : (
        <div>
          <div className="fb-lineup-section-title">Starting XI ({starting.length})</div>
          <div className="fb-lineup-list">
            {starting.map((player, idx) => {
              const pid = player.id ?? player.player_id ?? player.playerId;
              return (
                <PlayerRow
                  key={pid ?? `st-${idx}`}
                  player={player}
                  teamName={activeTeamName}
                  lastDelta={pid != null ? lastDeltas?.[pid] : undefined}
                  onSelectPlayer={onSelectPlayer}
                />
              );
            })}
          </div>

          {bench.length > 0 && (
            <>
              <div className="fb-lineup-section-title">Bench ({bench.length})</div>
              <div className="fb-lineup-list">
                {bench.map((player, idx) => {
                  const pid = player.id ?? player.player_id ?? player.playerId;
                  return (
                    <PlayerRow
                      key={pid ?? `bn-${idx}`}
                      player={player}
                      teamName={activeTeamName}
                      lastDelta={pid != null ? lastDeltas?.[pid] : undefined}
                      onSelectPlayer={onSelectPlayer}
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
