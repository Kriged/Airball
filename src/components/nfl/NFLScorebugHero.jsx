import { Link } from 'react-router-dom';
import * as teamLogoUtils from '../../utils/useTeamLogos';
import { useTimezone } from '../../context/useTimezone';
import './NFLScorebugHero.css';

const optimizeLogoUrl =
  typeof teamLogoUtils.optimizeLogoUrl === 'function'
    ? teamLogoUtils.optimizeLogoUrl
    : (url) => url;

function parseQuarterRow(periods, explicitOvertime) {
  const safePeriods = Array.isArray(periods) ? periods : [];
  const quarters = [0, 1, 2, 3].map((idx) => {
    const val = safePeriods[idx];
    return val !== undefined && val !== null && val !== '' ? val : '—';
  });

  let overtime = '—';
  if (safePeriods.length > 4) {
    const otTotal = safePeriods.slice(4).reduce((sum, val) => {
      const num = Number(val);
      return Number.isNaN(num) ? sum : sum + num;
    }, 0);
    overtime = otTotal;
  } else if (explicitOvertime !== undefined && explicitOvertime !== null && explicitOvertime !== '') {
    overtime = explicitOvertime;
  }

  return { quarters, overtime, hasData: safePeriods.length > 0 };
}

function getLineScoreData(game) {
  if (
    Array.isArray(game.awayQuarters) &&
    Array.isArray(game.homeQuarters) &&
    (game.awayQuarters.length > 0 || game.homeQuarters.length > 0)
  ) {
    return {
      away: parseQuarterRow(game.awayQuarters, game.awayOvertime),
      home: parseQuarterRow(game.homeQuarters, game.homeOvertime),
    };
  }

  if (Array.isArray(game.lineScore) && game.lineScore.length > 0) {
    const awayAbbr = (game.awayAbbr || '').toUpperCase();
    const homeAbbr = (game.homeAbbr || '').toUpperCase();

    const awayEntry =
      (awayAbbr && game.lineScore.find((row) => (row?.abbr || '').toUpperCase() === awayAbbr)) ||
      game.lineScore[0];
    const homeEntry =
      (homeAbbr && game.lineScore.find((row) => (row?.abbr || '').toUpperCase() === homeAbbr)) ||
      game.lineScore[1];

    return {
      away: parseQuarterRow(awayEntry?.periods || awayEntry?.quarters, game.awayOvertime),
      home: parseQuarterRow(homeEntry?.periods || homeEntry?.quarters, game.homeOvertime),
    };
  }

  return {
    away: parseQuarterRow([], game.awayOvertime),
    home: parseQuarterRow([], game.homeOvertime),
  };
}

function extractYardageStats(teamStats) {
  if (!teamStats) return [];

  const rows = Array.isArray(teamStats.rows) ? teamStats.rows : [];
  const findRow = (patterns) =>
    rows.find((row) => {
      const label = String(row?.label ?? row?.name ?? row?.stat ?? '').trim().toLowerCase();
      return patterns.some((pattern) => label === pattern || label.includes(pattern));
    });

  const totalRow = findRow(['total yards', 'total yds']);
  const passRow = findRow(['passing yards', 'passing', 'pass yards']);
  const rushRow = findRow(['rushing yards', 'rushing', 'rush yards']);

  const metrics = [
    {
      key: 'total',
      label: 'Total Yards',
      away: totalRow?.away ?? teamStats.totalYards?.away,
      home: totalRow?.home ?? teamStats.totalYards?.home,
    },
    {
      key: 'pass',
      label: 'Pass',
      away: passRow?.away ?? teamStats.passingYards?.away,
      home: passRow?.home ?? teamStats.passingYards?.home,
    },
    {
      key: 'rush',
      label: 'Rush',
      away: rushRow?.away ?? teamStats.rushingYards?.away,
      home: rushRow?.home ?? teamStats.rushingYards?.home,
    },
  ];

  return metrics.filter(
    (m) => m.away !== undefined && m.away !== null && m.home !== undefined && m.home !== null
  );
}

function getActiveQuarterIndex(quarterStr) {
  const q = String(quarterStr || '').toUpperCase();
  if (q.includes('1')) return 0;
  if (q.includes('2')) return 1;
  if (q.includes('3')) return 2;
  if (q.includes('4')) return 3;
  if (q.includes('OT')) return 4;
  return -1;
}

function NFLScorebugHero({ game, teamLogos, scoreFlashing }) {
  const { formatTime } = useTimezone();
  if (!game) return null;

  const status = String(game.status || '').toUpperCase();
  const isLive = status === 'LIVE';
  const isFinal = status === 'FINAL';
  const isUpcoming = status === 'UPCOMING' || (!isLive && !isFinal);

  const awayScore = game.awayScore ?? (isUpcoming ? '—' : 0);
  const homeScore = game.homeScore ?? (isUpcoming ? '—' : 0);

  const numHome = Number(homeScore);
  const numAway = Number(awayScore);
  const hasScores = !isUpcoming && !Number.isNaN(numHome) && !Number.isNaN(numAway);

  const diff = numHome - numAway;
  let leadText = 'TIED';
  let leadColor = '#FFB800';
  if (diff > 0) {
    leadText = `${game.homeAbbr || 'HOME'} by ${diff}`;
    leadColor = '#00E676';
  } else if (diff < 0) {
    leadText = `${game.awayAbbr || 'AWAY'} by ${Math.abs(diff)}`;
    leadColor = '#00D2FF';
  }

  const awayLogoUrl = optimizeLogoUrl(game.awayLogo || teamLogos?.[game.awayAbbr]);
  const homeLogoUrl = optimizeLogoUrl(game.homeLogo || teamLogos?.[game.homeAbbr]);

  const awayHasPossession =
    (Boolean(game.awayAbbr) &&
      (game.currentDrive?.team === game.awayAbbr ||
        game.situation?.possession === game.awayAbbr)) ||
    game.possession === 'AWAY';

  const homeHasPossession =
    (Boolean(game.homeAbbr) &&
      (game.currentDrive?.team === game.homeAbbr ||
        game.situation?.possession === game.homeAbbr)) ||
    game.possession === 'HOME';

  const downDistance =
    game.situation?.downDistanceText || game.situation?.shortDownDistanceText || '';

  const lineScoreData = !isUpcoming ? getLineScoreData(game) : null;
  const activeQIndex = isLive ? getActiveQuarterIndex(game.quarter) : -1;
  const yardageMetrics = extractYardageStats(game.teamStats);

  const hasCurrentDrive = isLive && Boolean(game.currentDrive?.description);
  const latestScoringPlay =
    !hasCurrentDrive && Array.isArray(game.scoringSummary) && game.scoringSummary.length > 0
      ? game.scoringSummary[game.scoringSummary.length - 1]
      : null;

  const latestScoreDesc =
    latestScoringPlay?.description || latestScoringPlay?.text || latestScoringPlay?.play || '';
  const latestScoreMeta = [
    latestScoringPlay?.team,
    latestScoringPlay?.quarter,
    latestScoringPlay?.time || latestScoringPlay?.clock,
  ]
    .filter(Boolean)
    .join(' • ');

  return (
    <div className="glass-panel nfl-scorebug-hero">
      {/* Subtle Football Field Watermark */}
      <svg
        className="nfl-scorebug-watermark"
        viewBox="0 0 160 100"
        fill="none"
        aria-hidden="true"
      >
        <rect x="6" y="8" width="148" height="84" rx="4" stroke="#FFFFFF" strokeWidth="2.5" />
        <line x1="26" y1="8" x2="26" y2="92" stroke="#FFFFFF" strokeWidth="2" />
        <line x1="134" y1="8" x2="134" y2="92" stroke="#FFFFFF" strokeWidth="2" />
        <line x1="53" y1="8" x2="53" y2="92" stroke="#FFFFFF" strokeWidth="1.5" />
        <line x1="80" y1="8" x2="80" y2="92" stroke="#FFFFFF" strokeWidth="2.5" />
        <line x1="107" y1="8" x2="107" y2="92" stroke="#FFFFFF" strokeWidth="1.5" />
        <circle cx="80" cy="50" r="10" stroke="#FFFFFF" strokeWidth="1.5" />
        <line x1="36" y1="36" x2="124" y2="36" stroke="#FFFFFF" strokeWidth="1" strokeDasharray="3 5" />
        <line x1="36" y1="64" x2="124" y2="64" stroke="#FFFFFF" strokeWidth="1" strokeDasharray="3 5" />
      </svg>

      {/* Top Status Row */}
      <div className="nfl-scorebug-top-row">
        <div className="nfl-scorebug-status-group">
          <span
            className={`nfl-scorebug-status-badge ${isLive ? 'live' : isFinal ? 'final' : 'upcoming'}`}
          >
            {isLive && (
              <span className="nfl-scorebug-pulse-wrap" aria-hidden="true">
                <span className="nfl-scorebug-pulse-ring" />
                <span className="nfl-scorebug-pulse-core" />
              </span>
            )}
            <span>{isLive ? game.quarter || 'LIVE' : isFinal ? 'FINAL' : 'UPCOMING'}</span>
          </span>

          <div className="nfl-scorebug-clock">
            {isLive
              ? game.time || '00:00'
              : isFinal
                ? 'Final'
                : formatTime(game, { includeDay: true }) || 'Scheduled'}
          </div>

          {isLive && downDistance && (
            <div className="nfl-scorebug-down-pill">{downDistance}</div>
          )}
        </div>

        <div className="nfl-scorebug-broadcast">
          {game.arena && <span className="hidden-mobile nfl-scorebug-venue">{game.arena}</span>}
          <span className="nfl-scorebug-tv-badge">{game.broadcast || 'NFL Broadcast'}</span>
          <Link to={`/nfl/games/${game.id}`} className="nfl-scorebug-box-link">
            Full Box →
          </Link>
        </div>
      </div>

      {/* Matchup Row */}
      <div className="nfl-scorebug-matchup-grid">
        {/* Away Team */}
        <div className="nfl-scorebug-team-side">
          <div
            className="nfl-scorebug-team-badge"
            style={{
              background: game.awayColor ? `${game.awayColor}22` : '#0f0f0f',
              borderColor: game.awayColor ? `${game.awayColor}50` : '#242424',
              color: game.awayColor || '#e5e5e5',
            }}
          >
            {awayLogoUrl ? (
              <>
                <img
                  src={awayLogoUrl}
                  alt={game.awayAbbr || 'AWAY'}
                  className="nfl-scorebug-badge-logo"
                  decoding="async"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                    const fallback = e.currentTarget.nextElementSibling;
                    if (fallback) fallback.style.display = 'inline';
                  }}
                />
                <span className="nfl-scorebug-badge-fallback" style={{ display: 'none' }}>
                  {game.awayAbbr || 'AWAY'}
                </span>
              </>
            ) : (
              game.awayAbbr || 'AWAY'
            )}
          </div>

          <div className="nfl-scorebug-team-info">
            <div className="nfl-scorebug-name-row">
              <h2 className="nfl-scorebug-team-name">{game.away || game.awayAbbr || 'Away'}</h2>
              {awayHasPossession && (
                <span className="nfl-scorebug-possession-dot" title="Current Possession" />
              )}
            </div>
            {(game.awayRecord || game.awayConference) && (
              <p className="nfl-scorebug-team-record">
                {[game.awayRecord, game.awayConference].filter(Boolean).join(' • ')}
              </p>
            )}
          </div>
        </div>

        {/* Center Tabular Score */}
        <div className="nfl-scorebug-center-score">
          <div className={`nfl-scorebug-numbers-row ${scoreFlashing ? 'animate-score-flash' : ''}`}>
            <span>{isUpcoming ? '—' : awayScore}</span>
            <span className="nfl-scorebug-score-sep">-</span>
            <span>{isUpcoming ? '—' : homeScore}</span>
          </div>
          {hasScores && (
            <span
              className="nfl-scorebug-lead-pill"
              style={{ color: leadColor, borderColor: `${leadColor}40` }}
            >
              {leadText}
            </span>
          )}
        </div>

        {/* Home Team */}
        <div className="nfl-scorebug-team-side home">
          <div className="nfl-scorebug-team-info">
            <div className="nfl-scorebug-name-row home">
              {homeHasPossession && (
                <span className="nfl-scorebug-possession-dot" title="Current Possession" />
              )}
              <h2 className="nfl-scorebug-team-name">{game.home || game.homeAbbr || 'Home'}</h2>
            </div>
            {(game.homeRecord || game.homeConference) && (
              <p className="nfl-scorebug-team-record">
                {[game.homeRecord, game.homeConference].filter(Boolean).join(' • ')}
              </p>
            )}
          </div>

          <div
            className="nfl-scorebug-team-badge"
            style={{
              background: game.homeColor ? `${game.homeColor}22` : '#0f0f0f',
              borderColor: game.homeColor ? `${game.homeColor}50` : '#242424',
              color: game.homeColor || '#e5e5e5',
            }}
          >
            {homeLogoUrl ? (
              <>
                <img
                  src={homeLogoUrl}
                  alt={game.homeAbbr || 'HOME'}
                  className="nfl-scorebug-badge-logo"
                  decoding="async"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                    const fallback = e.currentTarget.nextElementSibling;
                    if (fallback) fallback.style.display = 'inline';
                  }}
                />
                <span className="nfl-scorebug-badge-fallback" style={{ display: 'none' }}>
                  {game.homeAbbr || 'HOME'}
                </span>
              </>
            ) : (
              game.homeAbbr || 'HOME'
            )}
          </div>
        </div>
      </div>

      {/* Quarter Line Score Table */}
      {!isUpcoming && lineScoreData && (
        <div className="nfl-scorebug-linescore-wrapper">
          <table className="nfl-scorebug-linescore-table">
            <thead>
              <tr>
                <th className="team-col">Team</th>
                <th className={activeQIndex === 0 ? 'active-header' : ''}>Q1</th>
                <th className={activeQIndex === 1 ? 'active-header' : ''}>Q2</th>
                <th className={activeQIndex === 2 ? 'active-header' : ''}>Q3</th>
                <th className={activeQIndex === 3 ? 'active-header' : ''}>Q4</th>
                <th className={activeQIndex === 4 ? 'active-header' : ''}>OT</th>
                <th className="total-col">T</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="team-cell">
                  {awayLogoUrl && (
                    <img
                      src={awayLogoUrl}
                      alt=""
                      className="table-team-logo"
                      decoding="async"
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                      }}
                    />
                  )}
                  <span className="nfl-scorebug-table-abbr">{game.awayAbbr || ''}</span>
                  <span className="nfl-scorebug-table-name">{game.away || ''}</span>
                </td>
                {lineScoreData.away.quarters.map((val, idx) => (
                  <td
                    key={`away-q-${idx + 1}`}
                    className={activeQIndex === idx ? 'active-q' : ''}
                  >
                    {val}
                  </td>
                ))}
                <td className={activeQIndex === 4 ? 'active-q' : ''}>
                  {lineScoreData.away.overtime}
                </td>
                <td className="total-cell">{awayScore}</td>
              </tr>
              <tr>
                <td className="team-cell">
                  {homeLogoUrl && (
                    <img
                      src={homeLogoUrl}
                      alt=""
                      className="table-team-logo"
                      decoding="async"
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                      }}
                    />
                  )}
                  <span className="nfl-scorebug-table-abbr">{game.homeAbbr || ''}</span>
                  <span className="nfl-scorebug-table-name">{game.home || ''}</span>
                </td>
                {lineScoreData.home.quarters.map((val, idx) => (
                  <td
                    key={`home-q-${idx + 1}`}
                    className={activeQIndex === idx ? 'active-q' : ''}
                  >
                    {val}
                  </td>
                ))}
                <td className={activeQIndex === 4 ? 'active-q' : ''}>
                  {lineScoreData.home.overtime}
                </td>
                <td className="total-cell">{homeScore}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {/* Quick Yardage Strip */}
      {yardageMetrics.length > 0 && (
        <div className="nfl-scorebug-yardage-strip">
          <span className="nfl-scorebug-yardage-teams">
            {game.awayAbbr || 'AWAY'} vs {game.homeAbbr || 'HOME'}
          </span>
          <div className="nfl-scorebug-yardage-items">
            {yardageMetrics.map((metric, idx) => (
              <span key={metric.key} className="nfl-scorebug-yardage-item">
                {idx > 0 && <span className="nfl-scorebug-yardage-sep">•</span>}
                <span className="nfl-scorebug-yardage-label">{metric.label}:</span>{' '}
                <span className="nfl-scorebug-yardage-val">
                  {metric.away} vs {metric.home}
                </span>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Bottom Drive / Latest Scoring Play Banner */}
      {hasCurrentDrive && (
        <div className="nfl-scorebug-momentum-banner">
          <div className="nfl-scorebug-momentum-text-box">
            <span className="nfl-scorebug-banner-dot live" aria-hidden="true" />
            <span className="nfl-scorebug-momentum-tag">
              CURRENT DRIVE{game.currentDrive.team ? ` • ${game.currentDrive.team}` : ''}
            </span>
            <p className="nfl-scorebug-momentum-desc">{game.currentDrive.description}</p>
          </div>
          {game.currentDrive.summary && (
            <span className="nfl-scorebug-momentum-time">{game.currentDrive.summary}</span>
          )}
        </div>
      )}

      {!hasCurrentDrive && latestScoringPlay && latestScoreDesc && (
        <div className="nfl-scorebug-momentum-banner">
          <div className="nfl-scorebug-momentum-text-box">
            <span className="nfl-scorebug-banner-dot" aria-hidden="true" />
            <span className="nfl-scorebug-momentum-tag">LATEST SCORING PLAY</span>
            <p className="nfl-scorebug-momentum-desc">{latestScoreDesc}</p>
          </div>
          {latestScoreMeta && (
            <span className="nfl-scorebug-momentum-time">{latestScoreMeta}</span>
          )}
        </div>
      )}
    </div>
  );
}

export default NFLScorebugHero;
