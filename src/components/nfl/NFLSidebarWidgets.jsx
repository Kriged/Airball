import { useState } from 'react';
import { Link } from 'react-router-dom';
import * as teamLogoUtils from '../../utils/useTeamLogos';
import { RatingBadge, mergePlayerRating } from '../../features/ratings';
import LoadingState from '../LoadingState';
import './NFLSidebarWidgets.css';

const optimizeLogoUrl =
  typeof teamLogoUtils.optimizeLogoUrl === 'function'
    ? teamLogoUtils.optimizeLogoUrl
    : (url) => url;

const CATEGORY_MAP = {
  passing: { badge: 'PASS', cls: 'cat-pass', defaultPos: 'QB' },
  pass: { badge: 'PASS', cls: 'cat-pass', defaultPos: 'QB' },
  rushing: { badge: 'RUSH', cls: 'cat-rush', defaultPos: 'RB' },
  rush: { badge: 'RUSH', cls: 'cat-rush', defaultPos: 'RB' },
  receiving: { badge: 'REC', cls: 'cat-rec', defaultPos: 'WR' },
  rec: { badge: 'REC', cls: 'cat-rec', defaultPos: 'WR' },
};

function getInitials(name) {
  if (!name || typeof name !== 'string') return '—';
  const parts = name.trim().split(/\s+/);
  if (parts.length === 0) return '—';
  return parts
    .map((part) => part[0] || '')
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

function resolveCategoryMeta(rawCategory) {
  const key = String(rawCategory || '').trim().toLowerCase();
  return CATEGORY_MAP[key] || {
    badge: key ? key.slice(0, 4).toUpperCase() : 'STAT',
    cls: '',
    defaultPos: '',
  };
}

function normalizeGamePerformer(item, fallbackCategory) {
  if (!item || typeof item !== 'object') return null;
  const name = item.name || item.player || item.displayName;
  if (!name) return null;

  const category = item.category || item.statCategory || item.type || fallbackCategory;
  const catMeta = resolveCategoryMeta(category);
  const yardsVal = item.yards ?? item.yds ?? item.value ?? null;
  const tdsVal = item.tds ?? item.td ?? null;

  return {
    id: item.id ?? item.playerId ?? item.player_id ?? null,
    name,
    team: item.team || item.teamAbbr || '',
    pos: item.pos || item.position || catMeta.defaultPos,
    badge: catMeta.badge,
    badgeCls: catMeta.cls,
    yards: yardsVal,
    tds: tdsVal,
    summary: item.summary || item.statsLine || '',
    color: item.color || '',
    cirRating: item.cirRating ?? null,
    delta: item.delta ?? item.ratingDelta ?? null,
    ratingDelta: item.ratingDelta ?? null,
    zScore: item.zScore ?? item.z_score ?? null,
    isProvisional: item.isProvisional ?? item.is_provisional,
    hasParticipated: item.hasParticipated ?? item.has_participated,
    minutesPlayed: item.minutesPlayed ?? item.minutes_played,
    breakdown: item.breakdown,
  };
}

function extractGamePerformers(rawPerformers) {
  if (!rawPerformers) return [];

  if (Array.isArray(rawPerformers)) {
    return rawPerformers
      .map((item) => normalizeGamePerformer(item, item?.category))
      .filter(Boolean)
      .slice(0, 6);
  }

  if (typeof rawPerformers === 'object') {
    const entries = [
      ['passing', rawPerformers.passing || rawPerformers.Passing],
      ['rushing', rawPerformers.rushing || rawPerformers.Rushing],
      ['receiving', rawPerformers.receiving || rawPerformers.Receiving],
    ];

    const normalized = [];
    entries.forEach(([catKey, value]) => {
      if (Array.isArray(value)) {
        value.slice(0, 2).forEach((entry) => {
          const parsed = normalizeGamePerformer(entry, catKey);
          if (parsed) normalized.push(parsed);
        });
      } else if (value && typeof value === 'object') {
        const parsed = normalizeGamePerformer(value, catKey);
        if (parsed) normalized.push(parsed);
      }
    });

    return normalized.slice(0, 6);
  }

  return [];
}

function buildSeasonLeaderRows(seasonLeaders) {
  if (!seasonLeaders || typeof seasonLeaders !== 'object') return [];

  const buckets = [
    { key: 'Passing', cat: 'passing', list: seasonLeaders.Passing || seasonLeaders.passing },
    { key: 'Rushing', cat: 'rushing', list: seasonLeaders.Rushing || seasonLeaders.rushing },
    { key: 'Receiving', cat: 'receiving', list: seasonLeaders.Receiving || seasonLeaders.receiving },
  ];

  const rows = [];
  buckets.forEach(({ key, cat, list }) => {
    if (!Array.isArray(list)) return;
    const catMeta = resolveCategoryMeta(cat);
    list.slice(0, 2).forEach((leader) => {
      if (!leader?.name) return;
      rows.push({
        id: leader.id ?? leader.playerId ?? leader.player_id ?? null,
        name: leader.name,
        team: leader.team || '',
        pos: leader.pos || catMeta.defaultPos,
        badge: catMeta.badge,
        badgeCls: catMeta.cls,
        yards: leader.value ?? null,
        tds: null,
        summary: leader.rank ? `#${leader.rank} NFL ${key}` : `NFL ${key} Leader`,
        color: leader.color || '',
        cirRating: leader.cirRating ?? null,
        delta: leader.delta ?? leader.ratingDelta ?? null,
        ratingDelta: leader.ratingDelta ?? null,
        zScore: leader.zScore ?? leader.z_score ?? null,
        isProvisional: leader.isProvisional ?? leader.is_provisional,
        hasParticipated: leader.hasParticipated ?? leader.has_participated,
        minutesPlayed: leader.minutesPlayed ?? leader.minutes_played,
        breakdown: leader.breakdown,
      });
    });
  });

  return rows.slice(0, 6);
}

export function NFLTopPerformers({
  performers,
  seasonLeaders,
  game,
  liveRatings = {},
  lastDeltas = {},
  loading = false,
}) {
  const isUpcoming = game?.status === 'UPCOMING';
  const rawGamePerformers = performers ?? game?.topPerformers;
  const gameRows = isUpcoming ? [] : extractGamePerformers(rawGamePerformers);
  const usingGamePerformers = gameRows.length > 0;
  const rows = isUpcoming ? [] : (usingGamePerformers ? gameRows : buildSeasonLeaderRows(seasonLeaders));

  const subLabel = isUpcoming ? '' : (usingGamePerformers ? 'GAME LEADERS' : 'SEASON LEADERS');

  return (
    <div className="glass-panel nfl-widget-card">
      <div className="nfl-widget-header">
        <h3 className="nfl-widget-title">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="#FFB800" aria-hidden="true">
            <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
          </svg>
          <span>Top Performers</span>
        </h3>
        <span className={`nfl-widget-sublabel ${usingGamePerformers && game?.status === 'LIVE' ? 'is-live' : ''}`}>
          {subLabel}
        </span>
      </div>

      {rows.length > 0 ? (
        <div className="nfl-performers-list">
          {rows.map((p, idx) => {
            const formattedYds =
              typeof p.yards === 'number'
                ? `${p.yards.toLocaleString()} YDS`
                : p.yards !== null && p.yards !== undefined && p.yards !== ''
                  ? `${p.yards} YDS`
                  : '— YDS';
            const hasTds = typeof p.tds === 'number' && p.tds > 0;
            const metaParts = [p.team, p.pos].filter(Boolean);
            const liveEntry = p.id != null ? liveRatings?.[p.id] : null;
            const hasCir =
              (p.cirRating !== undefined && p.cirRating !== null) || Boolean(liveEntry);
            const ratingData = hasCir
              ? mergePlayerRating({ ...p, rating: undefined }, liveRatings)
              : null;

            return (
              <div
                key={`${p.badge}-${p.name}-${p.team || idx}`}
                className="nfl-performer-row"
              >
                <div className="nfl-performer-left">
                  <div
                    className="nfl-performer-avatar"
                    style={
                      p.color
                        ? { borderColor: p.color, color: p.color }
                        : undefined
                    }
                  >
                    {getInitials(p.name)}
                  </div>
                  <div className="nfl-performer-info">
                    <div className="nfl-performer-name-row">
                      <span className="nfl-performer-name">{p.name}</span>
                      {hasCir && (
                        <RatingBadge
                          ratingData={ratingData}
                          playerName={p.name}
                          lastDelta={p.id != null ? lastDeltas?.[p.id] : undefined}
                          sport="nfl"
                          size="sm"
                        />
                      )}
                      <span className={`nfl-cat-badge ${p.badgeCls}`}>{p.badge}</span>
                    </div>
                    <div className="nfl-performer-meta">
                      {metaParts.length > 0 ? metaParts.join(' • ') : 'NFL'}
                    </div>
                  </div>
                </div>

                <div className="nfl-performer-stats">
                  <div className="nfl-performer-primary">
                    {formattedYds}
                    {hasTds ? <span className="nfl-performer-td">{p.tds} TD</span> : null}
                  </div>
                  {p.summary ? (
                    <div className="nfl-performer-sub" title={p.summary}>
                      {p.summary}
                    </div>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      ) : loading ? (
        <LoadingState
          variant="table"
          count={4}
          showLabel={false}
          label="Loading season leaders..."
        />
      ) : (
        <div className="nfl-widget-empty">
          Top performers will appear once game or season statistics load.
        </div>
      )}
    </div>
  );
}

export function NFLMiniStandings({ standings, teamLogos, loading = false }) {
  const [activeConf, setActiveConf] = useState('AFC');

  const rawList = Array.isArray(standings?.[activeConf]) ? standings[activeConf] : [];
  const rows = rawList.slice(0, 8);

  return (
    <div className="glass-panel nfl-widget-card">
      <div className="nfl-widget-header">
        <span className="nfl-widget-title">Conference Standings</span>
        <div className="nfl-mini-conf-pills">
          <button
            type="button"
            className={`nfl-mini-conf-btn ${activeConf === 'AFC' ? 'active' : ''}`}
            onClick={() => setActiveConf('AFC')}
          >
            AFC
          </button>
          <button
            type="button"
            className={`nfl-mini-conf-btn ${activeConf === 'NFC' ? 'active' : ''}`}
            onClick={() => setActiveConf('NFC')}
          >
            NFC
          </button>
        </div>
      </div>

      {rows.length > 0 ? (
        <div className="nfl-mini-table-scroll">
          <table className="nfl-mini-standings-table">
            <thead>
              <tr>
                <th style={{ textAlign: 'left', paddingLeft: 4 }}># Team</th>
                <th>W</th>
                <th>L</th>
                <th>T</th>
                <th>PCT</th>
                <th style={{ textAlign: 'right', paddingRight: 4 }}>STRK</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((team, idx) => {
                const abbr = team?.abbr || '';
                const shortName = team?.team ? team.team.split(' ').pop() : abbr || '—';
                const logoSrc = abbr ? optimizeLogoUrl(teamLogos?.[abbr]) : '';
                const rank = team?.rank ?? idx + 1;
                const streak = team?.streak || '—';
                const isWinStreak = typeof streak === 'string' && streak.startsWith('W');
                const isLossStreak = typeof streak === 'string' && streak.startsWith('L');
                const streakCls = isWinStreak ? 'is-win' : isLossStreak ? 'is-loss' : '';

                return (
                  <tr key={abbr || `${shortName}-${idx}`}>
                    <td>
                      <Link to={`/nfl/teams/${abbr}`} className="nfl-mini-team-cell">
                        <span className={`nfl-mini-rank ${rank <= 7 ? 'is-playoff' : ''}`}>
                          {rank}
                        </span>
                        {logoSrc ? (
                          <img
                            src={logoSrc}
                            alt=""
                            className="nfl-mini-team-logo"
                            decoding="async"
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                            }}
                          />
                        ) : null}
                        <span className="nfl-mini-team-name">{shortName}</span>
                      </Link>
                    </td>
                    <td className="nfl-mini-wins">{team?.wins ?? 0}</td>
                    <td>{team?.losses ?? 0}</td>
                    <td>{team?.ties ?? 0}</td>
                    <td>{team?.pct ?? '—'}</td>
                    <td style={{ textAlign: 'right', paddingRight: 4 }}>
                      <span className={`nfl-mini-streak ${streakCls}`}>{streak}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : loading ? (
        <LoadingState
          variant="table"
          count={4}
          showLabel={false}
          label="Loading conference standings..."
        />
      ) : (
        <div className="nfl-widget-empty">
          Conference standings will populate as games are played.
        </div>
      )}

      <div className="nfl-mini-footer">
        <Link to="/nfl/standings" className="nfl-mini-footer-link">
          Full Standings →
        </Link>
      </div>
    </div>
  );
}
