import { Link } from 'react-router-dom';
import { useTimezone } from '../../context/useTimezone';
import FootballCrest from './FootballCrest';

function normalizeTeam(sideObj, game, prefix) {
  const name =
    (typeof sideObj === 'string' ? sideObj : sideObj?.name) ||
    game?.[`${prefix}Name`] ||
    game?.[prefix] ||
    (prefix === 'home' ? 'Home' : 'Away');
  const abbr =
    sideObj?.abbr ||
    sideObj?.shortName ||
    game?.[`${prefix}Abbr`] ||
    String(name).replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase();
  const slug =
    sideObj?.slug ||
    game?.[`${prefix}Slug`] ||
    String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const color = sideObj?.color || game?.[`${prefix}Color`] || '';
  const logo = sideObj?.logo || game?.[`${prefix}Logo`] || '';
  const record = sideObj?.record || game?.[`${prefix}Record`] || '';
  const form = sideObj?.form || game?.[`${prefix}Form`] || '';
  const score = game?.[`${prefix}Score`] ?? sideObj?.score;

  return { name, abbr, slug, color, logo, record, form, score };
}

function resolveStatusMeta(game, formatTime) {
  const raw = String(game?.status || '').toUpperCase();
  const minute = game?.minute ?? game?.clock ?? game?.time;

  if (raw === 'HT' || raw === 'HALFTIME') {
    return { kind: 'live', label: 'HT', isLive: true, isFinal: false, isUpcoming: false };
  }
  if (raw === 'LIVE' || raw === 'IN_PROGRESS' || raw === 'IN PROGRESS') {
    const clockLabel =
      minute !== undefined && minute !== null && minute !== ''
        ? String(minute).endsWith("'") || String(minute).includes(':')
          ? String(minute)
          : `${minute}'`
        : 'LIVE';
    return { kind: 'live', label: clockLabel, isLive: true, isFinal: false, isUpcoming: false };
  }
  if (raw === 'FINAL' || raw === 'FT' || raw === 'FULL_TIME' || raw === 'COMPLETED') {
    return { kind: 'final', label: 'FT', isLive: false, isFinal: true, isUpcoming: false };
  }

  const kickoffLabel =
    formatTime?.(game, { includeDay: true }) ||
    game?.kickoffLabel ||
    game?.time ||
    'Scheduled';
  return { kind: 'upcoming', label: kickoffLabel, isLive: false, isFinal: false, isUpcoming: true };
}

function extractGoalScorers(game, home, away) {
  const raw = game?.goalScorers || game?.scorers;
  if (raw && !Array.isArray(raw) && (Array.isArray(raw.home) || Array.isArray(raw.away))) {
    return {
      home: Array.isArray(raw.home) ? raw.home : [],
      away: Array.isArray(raw.away) ? raw.away : [],
    };
  }

  const homeList = [];
  const awayList = [];

  const source = Array.isArray(raw)
    ? raw
    : Array.isArray(game?.events)
      ? game.events.filter((ev) => {
          const t = String(ev?.type || '').toLowerCase();
          return t === 'goal' || t === 'penalty_goal' || t === 'own_goal' || t === 'penalty';
        })
      : [];

  source.forEach((ev) => {
    const player = ev?.player || ev?.playerName || ev?.scorer || '';
    const min = ev?.minute ?? ev?.min;
    const added = ev?.addedTime ? `+${ev.addedTime}` : '';
    const label = min !== undefined && min !== null ? `${min}${added}'` : '';
    const isPenalty = String(ev?.type || '').toLowerCase().includes('pen') || ev?.isPenalty;
    const isOwn = String(ev?.type || '').toLowerCase().includes('own') || ev?.isOwnGoal;
    const tag = isOwn ? ' (OG)' : isPenalty ? ' (P)' : '';
    const entry = { name: `${player}${tag}`, minute: label };

    const side = String(ev?.teamSide || ev?.side || '').toLowerCase();
    const teamRef = String(ev?.team || ev?.teamAbbr || '').toLowerCase();
    const teamSlugRef = String(ev?.teamSlug || '').toLowerCase();
    const homeSlugLower = String(home.teamSlug || game.homeSlug || '').toLowerCase();
    const awaySlugLower = String(away.teamSlug || game.awaySlug || '').toLowerCase();

    if (
      side === 'home' ||
      teamRef === 'home' ||
      (homeSlugLower && teamSlugRef === homeSlugLower) ||
      teamRef === home.abbr.toLowerCase() ||
      teamRef === home.name.toLowerCase()
    ) {
      homeList.push(entry);
    } else if (
      side === 'away' ||
      teamRef === 'away' ||
      (awaySlugLower && teamSlugRef === awaySlugLower) ||
      teamRef === away.abbr.toLowerCase() ||
      teamRef === away.name.toLowerCase()
    ) {
      awayList.push(entry);
    } else {
      homeList.push(entry);
    }
  });

  return { home: homeList, away: awayList };
}

function formatQuickStatValue(pair, suffix = '') {
  if (!pair || typeof pair !== 'object') return null;
  const h = pair.home ?? pair[0];
  const a = pair.away ?? pair[1];
  if (h === undefined || h === null || a === undefined || a === null) return null;
  const hs = String(h).endsWith(suffix) || !suffix ? h : `${h}${suffix}`;
  const as = String(a).endsWith(suffix) || !suffix ? a : `${a}${suffix}`;
  return `${hs} - ${as}`;
}

function FootballScorebugHero({ game, scoreFlashing = false, showDetailLink = true }) {
  const { formatTime } = useTimezone();
  if (!game) return null;

  const home = normalizeTeam(game.homeTeam, game, 'home');
  const away = normalizeTeam(game.awayTeam, game, 'away');
  const status = resolveStatusMeta(game, formatTime);

  const hasScores = !status.isUpcoming && home.score !== undefined && home.score !== null && away.score !== undefined && away.score !== null;
  const numHome = hasScores ? Number(home.score) : NaN;
  const numAway = hasScores ? Number(away.score) : NaN;

  let leadText = status.isUpcoming ? 'PRE-MATCH' : 'LEVEL';
  let isLeading = false;
  if (hasScores && !Number.isNaN(numHome) && !Number.isNaN(numAway)) {
    if (numHome > numAway) {
      leadText = `${home.abbr} +${numHome - numAway}`;
      isLeading = true;
    } else if (numAway > numHome) {
      leadText = `${away.abbr} +${numAway - numHome}`;
      isLeading = true;
    } else {
      leadText = 'DRAW';
    }
  }

  const scorers = !status.isUpcoming ? extractGoalScorers(game, home, away) : { home: [], away: [] };
  const hasScorers = scorers.home.length > 0 || scorers.away.length > 0;

  const competition = game.competition || game.leagueName || game.league?.toUpperCase?.() || 'Football';
  const matchday = game.matchday ? (String(game.matchday).toLowerCase().includes('match') ? game.matchday : `Matchday ${game.matchday}`) : game.round || '';
  const venue = game.venue || game.stadium || game.arena || '';
  const referee = game.referee || '';

  const stats = game.stats || game.teamStats || {};
  const possText = formatQuickStatValue(stats.possession, '%');
  const xgText = formatQuickStatValue(stats.xg ?? stats.xG);
  const shotsText = formatQuickStatValue(stats.shots);
  const hasQuickStats = Boolean(possText || xgText || shotsText);

  return (
    <section className="fb-scorebug" aria-label={`${home.name} vs ${away.name} scoreboard`}>
      {/* Subtle SVG Football Pitch Watermark */}
      <svg
        className="fb-scorebug-watermark"
        viewBox="0 0 180 110"
        fill="none"
        aria-hidden="true"
      >
        <rect x="6" y="6" width="168" height="98" rx="3" stroke="#b0e4cc" strokeWidth="2.2" />
        <line x1="90" y1="6" x2="90" y2="104" stroke="#b0e4cc" strokeWidth="2" />
        <circle cx="90" cy="55" r="16" stroke="#b0e4cc" strokeWidth="2" />
        <circle cx="90" cy="55" r="2.5" fill="#b0e4cc" />
        <rect x="6" y="28" width="26" height="54" stroke="#b0e4cc" strokeWidth="1.8" />
        <rect x="6" y="40" width="10" height="30" stroke="#b0e4cc" strokeWidth="1.6" />
        <rect x="148" y="28" width="26" height="54" stroke="#b0e4cc" strokeWidth="1.8" />
        <rect x="164" y="40" width="10" height="30" stroke="#b0e4cc" strokeWidth="1.6" />
        <path d="M32 45 A14 14 0 0 1 32 65" stroke="#b0e4cc" strokeWidth="1.5" />
        <path d="M148 45 A14 14 0 0 0 148 65" stroke="#b0e4cc" strokeWidth="1.5" />
      </svg>

      {/* Top Row: Competition + Matchday + Status Pill */}
      <div className="fb-scorebug-top">
        <div className="fb-scorebug-badges">
          <span className="fb-comp-badge">{competition}</span>
          {matchday && <span className="fb-matchday-pill">{matchday}</span>}
          <span className={`fb-status-pill is-${status.kind}`}>
            {status.isLive && <span className="fb-live-dot" aria-hidden="true" />}
            <span>{status.label}</span>
          </span>
        </div>

        {showDetailLink && game.id && (
          <Link to={`/football/games/${game.id}`} className="fb-scorebug-detail-link">
            Match Page →
          </Link>
        )}
      </div>

      {/* Matchup Row: HOME LEFT — SCORE — AWAY RIGHT */}
      <div className="fb-scorebug-matchup">
        <div className="fb-team-side is-home">
          <FootballCrest
            abbr={home.abbr}
            name={home.name}
            color={home.color}
            logo={home.logo}
            size="lg"
          />
          <div className="fb-team-info">
            <Link to={`/football/teams/${home.slug}`} className="fb-team-link">
              {home.name}
            </Link>
            <div className="fb-team-meta">
              {home.record ? `${home.record} · HOME` : 'HOME'}
              {home.form ? ` · ${home.form}` : ''}
            </div>
          </div>
        </div>

        <div className="fb-score-center">
          <div className={`fb-score-digits ${scoreFlashing ? 'is-flash' : ''}`}>
            <span
              className={`fb-score-digit ${
                status.isUpcoming ? 'is-muted' : numHome > numAway ? 'is-winner' : ''
              }`}
            >
              {status.isUpcoming ? '—' : home.score}
            </span>
            <span className="fb-score-sep" aria-hidden="true">:</span>
            <span
              className={`fb-score-digit ${
                status.isUpcoming ? 'is-muted' : numAway > numHome ? 'is-winner' : ''
              }`}
            >
              {status.isUpcoming ? '—' : away.score}
            </span>
          </div>
          <span className={`fb-lead-chip ${isLeading ? 'is-leading' : ''}`}>
            {leadText}
          </span>
        </div>

        <div className="fb-team-side is-away">
          <div className="fb-team-info">
            <Link to={`/football/teams/${away.slug}`} className="fb-team-link">
              {away.name}
            </Link>
            <div className="fb-team-meta">
              {away.form ? `${away.form} · ` : ''}
              {away.record ? `AWAY · ${away.record}` : 'AWAY'}
            </div>
          </div>
          <FootballCrest
            abbr={away.abbr}
            name={away.name}
            color={away.color}
            logo={away.logo}
            size="lg"
          />
        </div>
      </div>

      {/* Goal Scorers Summary */}
      {hasScorers && (
        <div className="fb-scorers-bar">
          <div className="fb-scorers-list">
            {scorers.home.map((s, idx) => (
              <span key={`hs-${idx}`} className="fb-scorer-item">
                <span>{typeof s === 'string' ? s : s.name}</span>
                {typeof s === 'object' && s.minute && (
                  <span className="fb-scorer-min">{s.minute}</span>
                )}
              </span>
            ))}
          </div>

          <span className="fb-scorers-center-icon" aria-hidden="true">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="9" />
              <polygon points="12 7 15.5 9.8 14.2 14 9.8 14 8.5 9.8" />
            </svg>
          </span>

          <div className="fb-scorers-list is-away">
            {scorers.away.map((s, idx) => (
              <span key={`as-${idx}`} className="fb-scorer-item">
                {typeof s === 'object' && s.minute && (
                  <span className="fb-scorer-min">{s.minute}</span>
                )}
                <span>{typeof s === 'string' ? s : s.name}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Footer: Venue & Referee + Quick Stats */}
      {(venue || referee || hasQuickStats) && (
        <div className="fb-scorebug-footer">
          <div className="fb-venue-meta">
            {venue && <span><strong>{venue}</strong></span>}
            {referee && <span>Ref: <strong>{referee}</strong></span>}
          </div>

          {hasQuickStats && (
            <div className="fb-quick-stats">
              {possText && (
                <span className="fb-quick-stat">
                  <span className="fb-quick-stat-label">Poss</span>
                  <span>{possText}</span>
                </span>
              )}
              {xgText && (
                <span className="fb-quick-stat">
                  <span className="fb-quick-stat-label">xG</span>
                  <span>{xgText}</span>
                </span>
              )}
              {shotsText && (
                <span className="fb-quick-stat">
                  <span className="fb-quick-stat-label">Shots</span>
                  <span>{shotsText}</span>
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export default FootballScorebugHero;
