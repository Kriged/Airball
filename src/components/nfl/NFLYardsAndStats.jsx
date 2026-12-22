import * as teamLogoUtils from '../../utils/useTeamLogos';
import { LoadingSpinner } from '../LoadingState';
import NFLDriveTracker from '../NFLDriveTracker';
import './NFLYardsAndStats.css';

const optimizeLogoUrl =
  typeof teamLogoUtils.optimizeLogoUrl === 'function'
    ? teamLogoUtils.optimizeLogoUrl
    : (url) => url;

function parseStatNumeric(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!raw || raw === '—' || raw === '-' || raw === 'N/A') return null;

  // Time of possession MM:SS -> total seconds
  const timeMatch = raw.match(/^(\d+):(\d{2})$/);
  if (timeMatch) {
    return Number(timeMatch[1]) * 60 + Number(timeMatch[2]);
  }

  // Efficiency / Comp-Att like "6-14" or "22/34" -> percentage when denominator > 0
  const ratioMatch = raw.match(/^(\d+(?:\.\d+)?)\s*[-/]\s*(\d+(?:\.\d+)?)$/);
  if (ratioMatch) {
    const num = Number(ratioMatch[1]);
    const den = Number(ratioMatch[2]);
    if (Number.isFinite(num) && Number.isFinite(den)) {
      return den > 0 ? (num / den) * 100 : num;
    }
  }

  // Percentage or plain number (handles commas & trailing units like "384 yds" or "62.5%")
  const cleaned = raw.replace(/,/g, '');
  const numMatch = cleaned.match(/^-?\d+(?:\.\d+)?/);
  if (numMatch) {
    const parsed = Number(numMatch[0]);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

function computeSplitWidths(awayRaw, homeRaw) {
  const awayNum = parseStatNumeric(awayRaw);
  const homeNum = parseStatNumeric(homeRaw);

  if (awayNum === null || homeNum === null) {
    return { comparable: false, awayPct: 50, homePct: 50, awayNum: null, homeNum: null };
  }

  const safeAway = Math.max(0, awayNum);
  const safeHome = Math.max(0, homeNum);
  const total = safeAway + safeHome;

  if (total <= 0) {
    return { comparable: true, awayPct: 50, homePct: 50, awayNum, homeNum };
  }

  const awayPct = Math.round((safeAway / total) * 1000) / 10;
  const homePct = Math.round((100 - awayPct) * 10) / 10;
  return { comparable: true, awayPct, homePct, awayNum, homeNum };
}

function isLowerBetterStat(label) {
  const lower = String(label || '').toLowerCase();
  return (
    lower.includes('turnover') ||
    lower.includes('penalt') ||
    lower.includes('fumble') ||
    lower.includes('interception') ||
    lower.includes('giveaway')
  );
}

function findRowByPatterns(rows, patterns) {
  if (!Array.isArray(rows)) return null;
  for (const pattern of patterns) {
    const found = rows.find((row) =>
      String(row?.label ?? row?.name ?? row?.stat ?? '').toLowerCase().includes(pattern)
    );
    if (found) return found;
  }
  return null;
}

function extractSpotlightStat(teamStats, directKey, rowPatterns) {
  const direct = teamStats?.[directKey];
  if (direct && (direct.away !== undefined || direct.home !== undefined)) {
    return {
      away: direct.away ?? '—',
      home: direct.home ?? '—',
    };
  }
  const matchedRow = findRowByPatterns(teamStats?.rows, rowPatterns);
  if (matchedRow) {
    return {
      away: matchedRow.away ?? '—',
      home: matchedRow.home ?? '—',
    };
  }
  return null;
}

function formatRecord(team) {
  if (!team || team.wins === undefined || team.losses === undefined) return '—';
  const ties = Number(team.ties);
  return `${team.wins}-${team.losses}${ties > 0 ? `-${ties}` : ''}`;
}

function formatDisplayValue(val) {
  if (val === null || val === undefined || val === '') return '—';
  return String(val);
}

function NFLYardsAndStats({ game, teamStats, teamSeasonInfo, teamLogos, detailLoading }) {
  if (!game) return null;

  const awayAbbr = game.awayAbbr || teamSeasonInfo?.away?.abbr || 'AWY';
  const homeAbbr = game.homeAbbr || teamSeasonInfo?.home?.abbr || 'HME';
  const awayName = game.away || teamSeasonInfo?.away?.name || awayAbbr;
  const homeName = game.home || teamSeasonInfo?.home?.name || homeAbbr;
  const awayLogo = optimizeLogoUrl(game.awayLogo || teamLogos?.[awayAbbr] || null);
  const homeLogo = optimizeLogoUrl(game.homeLogo || teamLogos?.[homeAbbr] || null);

  const rows = Array.isArray(teamStats?.rows) ? teamStats.rows : [];
  const hasDirectYards = Boolean(
    teamStats?.totalYards || teamStats?.passingYards || teamStats?.rushingYards
  );
  const hasUsableTeamStats = rows.length > 0 || hasDirectYards;

  const spotlightItems = hasUsableTeamStats
    ? [
        {
          key: 'totalYards',
          title: 'Total Yards',
          data: extractSpotlightStat(teamStats, 'totalYards', ['total yards', 'total net yards']),
        },
        {
          key: 'passingYards',
          title: 'Passing Yards',
          data: extractSpotlightStat(teamStats, 'passingYards', ['passing yards', 'net passing', 'passing']),
        },
        {
          key: 'rushingYards',
          title: 'Rushing Yards',
          data: extractSpotlightStat(teamStats, 'rushingYards', ['rushing yards', 'rushing']),
        },
      ].filter((item) => item.data !== null)
    : [];

  const renderLiveDrive = game.status === 'LIVE' && Boolean(game.currentDrive);

  const renderLoadingSkeleton = () => (
    <section className="glass-panel nfl-ys-card" aria-label="Loading team stats">
      <div className="nfl-ys-header">
        <div>
          <div className="nfl-ys-kicker">Team Comparison</div>
          <h3 className="nfl-ys-title">Yards &amp; Efficiency</h3>
        </div>
        <span className="nfl-ys-badge">Syncing</span>
      </div>

      <div className="nfl-ys-spotlight-grid">
        {['total', 'pass', 'rush'].map((key) => (
          <div className="nfl-ys-spotlight-card nfl-ys-skeleton-card" key={key}>
            <span className="nfl-ys-skeleton-line nfl-ys-skeleton-sm" />
            <div className="nfl-ys-skeleton-row">
              <span className="nfl-ys-skeleton-line nfl-ys-skeleton-lg" />
              <span className="nfl-ys-skeleton-line nfl-ys-skeleton-lg" />
            </div>
            <span className="nfl-ys-skeleton-bar" />
          </div>
        ))}
      </div>

      <div className="nfl-ys-rows-list">
        {['r1', 'r2', 'r3', 'r4', 'r5'].map((key) => (
          <div className="nfl-ys-stat-row" key={key}>
            <div className="nfl-ys-row-labels">
              <span className="nfl-ys-skeleton-line nfl-ys-skeleton-xs" />
              <span className="nfl-ys-skeleton-line nfl-ys-skeleton-md" />
              <span className="nfl-ys-skeleton-line nfl-ys-skeleton-xs" />
            </div>
            <span className="nfl-ys-skeleton-bar" />
          </div>
        ))}
      </div>
    </section>
  );

  const renderTeamStatsCard = () => (
    <section className="glass-panel nfl-ys-card" aria-label="Team yards and efficiency comparison">
      <div className="nfl-ys-header">
        <div>
          <div className="nfl-ys-kicker">Team Comparison</div>
          <h3 className="nfl-ys-title">
            Yards &amp; Efficiency: {awayAbbr} vs {homeAbbr}
          </h3>
        </div>
        <div className="nfl-ys-legend">
          <span className="nfl-ys-legend-item">
            <span className="nfl-ys-dot away" />
            {awayAbbr}
          </span>
          <span className="nfl-ys-legend-item">
            <span className="nfl-ys-dot home" />
            {homeAbbr}
          </span>
        </div>
      </div>

      {spotlightItems.length > 0 && (
        <div className="nfl-ys-spotlight-grid">
          {spotlightItems.map(({ key, title, data }) => {
            const split = computeSplitWidths(data.away, data.home);
            const awayLeads = split.comparable && split.awayNum > split.homeNum;
            const homeLeads = split.comparable && split.homeNum > split.awayNum;

            return (
              <div className="nfl-ys-spotlight-card" key={key}>
                <div className="nfl-ys-spotlight-label">{title}</div>
                <div className="nfl-ys-spotlight-values">
                  <div className={`nfl-ys-spotlight-side away ${awayLeads ? 'leader' : ''}`}>
                    <span className="nfl-ys-team-tag">{awayAbbr}</span>
                    <span className="nfl-ys-spotlight-num num-tabular">
                      {formatDisplayValue(data.away)}
                    </span>
                  </div>
                  <div className={`nfl-ys-spotlight-side home ${homeLeads ? 'leader' : ''}`}>
                    <span className="nfl-ys-team-tag">{homeAbbr}</span>
                    <span className="nfl-ys-spotlight-num num-tabular">
                      {formatDisplayValue(data.home)}
                    </span>
                  </div>
                </div>
                <div className="nfl-ys-split-track" aria-hidden="true">
                  <div className="nfl-ys-split-away" style={{ width: `${split.awayPct}%` }} />
                  <div className="nfl-ys-split-home" style={{ width: `${split.homePct}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {rows.length > 0 && (
        <div className="nfl-ys-rows-list">
          {rows.map((row, idx) => {
            const label = row?.label ?? row?.name ?? row?.stat ?? `Metric ${idx + 1}`;
            const awayVal = formatDisplayValue(row?.away);
            const homeVal = formatDisplayValue(row?.home);
            const split = computeSplitWidths(row?.away, row?.home);
            const lowerBetter = isLowerBetterStat(label);

            let awayBetter = false;
            let homeBetter = false;
            if (split.comparable && split.awayNum !== split.homeNum) {
              awayBetter = lowerBetter
                ? split.awayNum < split.homeNum
                : split.awayNum > split.homeNum;
              homeBetter = lowerBetter
                ? split.homeNum < split.awayNum
                : split.homeNum > split.awayNum;
            }

            return (
              <div className="nfl-ys-stat-row" key={`${label}-${idx}`}>
                <div className="nfl-ys-row-labels">
                  <span className={`nfl-ys-row-val away num-tabular ${awayBetter ? 'better' : ''}`}>
                    {awayVal}
                  </span>
                  <span className="nfl-ys-row-name">{label}</span>
                  <span className={`nfl-ys-row-val home num-tabular ${homeBetter ? 'better' : ''}`}>
                    {homeVal}
                  </span>
                </div>
                <div
                  className={`nfl-ys-bar-track ${split.comparable ? '' : 'uncomparable'}`}
                  aria-hidden="true"
                >
                  <div className="nfl-ys-bar-away" style={{ width: `${split.awayPct}%` }} />
                  <div className="nfl-ys-bar-home" style={{ width: `${split.homePct}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );

  const renderUpcomingSeasonPreview = () => {
    const awayInfo = teamSeasonInfo?.away || null;
    const homeInfo = teamSeasonInfo?.home || null;
    const hasSeasonData = Boolean(awayInfo || homeInfo);

    const pfAway = parseStatNumeric(awayInfo?.pf);
    const pfHome = parseStatNumeric(homeInfo?.pf);
    const paAway = parseStatNumeric(awayInfo?.pa);
    const paHome = parseStatNumeric(homeInfo?.pa);

    const hasPfCompare = pfAway !== null && pfHome !== null;
    const hasPaCompare = paAway !== null && paHome !== null;

    const pfSplit = hasPfCompare ? computeSplitWidths(pfAway, pfHome) : null;
    const paSplit = hasPaCompare ? computeSplitWidths(paAway, paHome) : null;

    const sides = [
      {
        side: 'away',
        role: 'Away',
        abbr: awayInfo?.abbr || awayAbbr,
        name: awayInfo?.name || awayName,
        logo: awayLogo,
        team: awayInfo,
      },
      {
        side: 'home',
        role: 'Home',
        abbr: homeInfo?.abbr || homeAbbr,
        name: homeInfo?.name || homeName,
        logo: homeLogo,
        team: homeInfo,
      },
    ];

    return (
      <section className="glass-panel nfl-ys-card" aria-label="Matchup preview and season stats">
        <div className="nfl-ys-header">
          <div>
            <div className="nfl-ys-kicker">
              {game.status === 'UPCOMING' ? 'Upcoming Matchup' : 'Team Context'}
            </div>
            <h3 className="nfl-ys-title">Matchup Preview &amp; Season Stats</h3>
          </div>
          <span className="nfl-ys-badge">
            {game.status === 'UPCOMING' ? 'Pre-Kickoff' : 'Season Form'}
          </span>
        </div>

        {!hasSeasonData ? (
          <div className="nfl-ys-empty-preview">
            {detailLoading ? (
              <span
                role="status"
                aria-busy="true"
                aria-live="polite"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                  color: 'var(--text-secondary, #a3a3a3)',
                }}
              >
                <LoadingSpinner size={16} />
                <span>Loading team season profiles and efficiency metrics...</span>
              </span>
            ) : (
              'Team box score and season comparison metrics will appear once available.'
            )}
          </div>
        ) : (
          <>
            <div className="nfl-ys-season-grid">
              {sides.map(({ side, role, abbr, name, logo, team }) => {
                const seed = Number(team?.rank) > 0 ? `#${team.rank}` : '—';
                return (
                  <article className={`nfl-ys-season-card ${side}`} key={side}>
                    <div className="nfl-ys-season-top">
                      <div className="nfl-ys-season-identity">
                        {logo ? (
                          <img
                            src={logo}
                            alt=""
                            className="nfl-ys-season-logo"
                            decoding="async"
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                            }}
                          />
                        ) : (
                          <div className="nfl-ys-season-logo-fallback">{abbr}</div>
                        )}
                        <div className="nfl-ys-season-names">
                          <span className="nfl-ys-season-role">{role}</span>
                          <h4 className="nfl-ys-season-abbr">{abbr}</h4>
                          <p className="nfl-ys-season-fullname">{name}</p>
                        </div>
                      </div>
                      <div className="nfl-ys-season-record-box">
                        <strong className="num-tabular">{formatRecord(team)}</strong>
                        <span>Record</span>
                      </div>
                    </div>

                    <dl className="nfl-ys-season-metrics">
                      <div>
                        <dt>Win %</dt>
                        <dd className="num-tabular">{formatDisplayValue(team?.pct)}</dd>
                      </div>
                      <div>
                        <dt>Streak</dt>
                        <dd className="num-tabular">{formatDisplayValue(team?.streak)}</dd>
                      </div>
                      <div>
                        <dt>Points For</dt>
                        <dd className="num-tabular">{formatDisplayValue(team?.pf)}</dd>
                      </div>
                      <div>
                        <dt>Points Against</dt>
                        <dd className="num-tabular">{formatDisplayValue(team?.pa)}</dd>
                      </div>
                      <div>
                        <dt>Conference</dt>
                        <dd>{formatDisplayValue(team?.conference)}</dd>
                      </div>
                      <div>
                        <dt>Playoff Seed</dt>
                        <dd className="num-tabular">{seed}</dd>
                      </div>
                    </dl>
                  </article>
                );
              })}
            </div>

            {(pfSplit || paSplit) && (
              <div className="nfl-ys-season-bars">
                {pfSplit && (
                  <div className="nfl-ys-stat-row">
                    <div className="nfl-ys-row-labels">
                      <span
                        className={`nfl-ys-row-val away num-tabular ${
                          pfAway > pfHome ? 'better' : ''
                        }`}
                      >
                        {awayAbbr} {awayInfo.pf}
                      </span>
                      <span className="nfl-ys-row-name">Points For (Season)</span>
                      <span
                        className={`nfl-ys-row-val home num-tabular ${
                          pfHome > pfAway ? 'better' : ''
                        }`}
                      >
                        {homeInfo.pf} {homeAbbr}
                      </span>
                    </div>
                    <div className="nfl-ys-bar-track" aria-hidden="true">
                      <div className="nfl-ys-bar-away" style={{ width: `${pfSplit.awayPct}%` }} />
                      <div className="nfl-ys-bar-home" style={{ width: `${pfSplit.homePct}%` }} />
                    </div>
                  </div>
                )}

                {paSplit && (
                  <div className="nfl-ys-stat-row">
                    <div className="nfl-ys-row-labels">
                      <span
                        className={`nfl-ys-row-val away num-tabular ${
                          paAway < paHome ? 'better' : ''
                        }`}
                      >
                        {awayAbbr} {awayInfo.pa}
                      </span>
                      <span className="nfl-ys-row-name">Points Against (Lower Better)</span>
                      <span
                        className={`nfl-ys-row-val home num-tabular ${
                          paHome < paAway ? 'better' : ''
                        }`}
                      >
                        {homeInfo.pa} {homeAbbr}
                      </span>
                    </div>
                    <div className="nfl-ys-bar-track" aria-hidden="true">
                      <div className="nfl-ys-bar-away" style={{ width: `${paSplit.awayPct}%` }} />
                      <div className="nfl-ys-bar-home" style={{ width: `${paSplit.homePct}%` }} />
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </section>
    );
  };

  return (
    <div className="nfl-ys-stack">
      {renderLiveDrive && <NFLDriveTracker drive={game.currentDrive} game={game} />}

      {hasUsableTeamStats
        ? renderTeamStatsCard()
        : detailLoading && game.status !== 'UPCOMING'
          ? renderLoadingSkeleton()
          : renderUpcomingSeasonPreview()}
    </div>
  );
}

export default NFLYardsAndStats;
