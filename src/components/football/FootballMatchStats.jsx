import FootballCrest from './FootballCrest';
import FootballMomentum from './FootballMomentum';

const STAT_DEFS = [
  { key: 'possession', aliases: ['possession', 'ballPossession'], label: 'Possession', suffix: '%' },
  { key: 'xg', aliases: ['xg', 'xG', 'expectedGoals', 'expected_goals'], label: 'Expected Goals (xG)', decimals: 2 },
  { key: 'shots', aliases: ['shots', 'totalShots'], label: 'Total Shots' },
  { key: 'shotsOnTarget', aliases: ['shotsOnTarget', 'shots_on_target', 'onTarget'], label: 'Shots on Target' },
  { key: 'corners', aliases: ['corners', 'cornerKicks'], label: 'Corners' },
  { key: 'fouls', aliases: ['fouls', 'foulsCommitted'], label: 'Fouls' },
  { key: 'bigChances', aliases: ['bigChances', 'big_chances'], label: 'Big Chances' },
  { key: 'passes', aliases: ['passes', 'totalPasses'], label: 'Passes' },
  { key: 'passAccuracy', aliases: ['passAccuracy', 'pass_accuracy', 'passPct'], label: 'Pass Accuracy', suffix: '%' },
];

function parseNumeric(val) {
  if (val === null || val === undefined || val === '') return NaN;
  const cleaned = String(val).replace(/%/g, '').trim();
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : NaN;
}

function buildRows(stats) {
  if (!stats || typeof stats !== 'object') return [];

  if (Array.isArray(stats.rows) && stats.rows.length > 0) {
    return stats.rows
      .filter((row) => row && row.label !== undefined && row.home !== undefined && row.away !== undefined)
      .map((row) => ({
        key: String(row.key || row.label).toLowerCase().replace(/\s+/g, '-'),
        label: row.label,
        home: row.home,
        away: row.away,
        suffix: row.suffix || '',
        decimals: row.decimals,
      }));
  }

  const rows = [];
  for (const def of STAT_DEFS) {
    let pair = null;
    for (const alias of def.aliases) {
      if (stats[alias] && typeof stats[alias] === 'object') {
        pair = stats[alias];
        break;
      }
    }
    if (!pair) continue;
    const home = pair.home ?? pair[0];
    const away = pair.away ?? pair[1];
    if (home === undefined || home === null || away === undefined || away === null) continue;
    rows.push({
      key: def.key,
      label: def.label,
      home,
      away,
      suffix: def.suffix || '',
      decimals: def.decimals,
    });
  }
  return rows;
}

function formatDisplay(val, suffix, decimals) {
  if (typeof val === 'number' && Number.isFinite(val)) {
    const formatted = decimals !== undefined ? val.toFixed(decimals) : val.toLocaleString();
    return suffix ? `${formatted}${suffix}` : formatted;
  }
  const num = parseNumeric(val);
  if (decimals !== undefined && Number.isFinite(num)) {
    const formatted = num.toFixed(decimals);
    return suffix ? `${formatted}${suffix}` : formatted;
  }
  const str = String(val);
  if (suffix && !str.endsWith(suffix)) return `${str}${suffix}`;
  return str;
}

/**
 * Clean football team comparison stat bars (solid colors, NO gradients).
 */
function FootballMatchStats({ game, stats, loading = false }) {
  const isUpcoming = String(game?.status || '').toUpperCase() === 'UPCOMING';
  const rows = isUpcoming ? [] : buildRows(stats ?? game?.stats ?? game?.teamStats);
  const momentum = isUpcoming ? [] : (Array.isArray(game?.momentum) ? game.momentum : []);
  const hasMomentum = momentum.length > 0;

  const homeName = game?.homeTeam?.name || game?.home || 'Home';
  const awayName = game?.awayTeam?.name || game?.away || 'Away';
  const homeAbbr = game?.homeTeam?.abbr || game?.homeAbbr || homeName.slice(0, 3).toUpperCase();
  const awayAbbr = game?.awayTeam?.abbr || game?.awayAbbr || awayName.slice(0, 3).toUpperCase();
  const homeColor = game?.homeTeam?.color || game?.homeColor || '';
  const awayColor = game?.awayTeam?.color || game?.awayColor || '';
  const homeLogo = game?.homeTeam?.logo || game?.homeLogo || '';
  const awayLogo = game?.awayTeam?.logo || game?.awayLogo || '';

  return (
    <section className="fb-card fb-card-padded" aria-label="Match statistics">
      <div className="fb-card-header">
        <h3 className="fb-card-title">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
            <path d="M3 3v18h18" />
            <path d="M7 15l4-4 4 3 5-6" />
          </svg>
          <span>Match Statistics</span>
        </h3>
        <span className="fb-card-sublabel">
          {isUpcoming ? 'PRE-MATCH' : 'TEAM COMPARISON'}
        </span>
      </div>

      {isUpcoming ? (
        <div className="fb-empty-state">
          <h3>Match Has Not Started</h3>
          <p>Live possession, xG, shots, passes, and attacking telemetry will appear once kick-off begins.</p>
        </div>
      ) : loading && rows.length === 0 ? (
        <div className="fb-stats-list" aria-hidden="true">
          {Array.from({ length: 5 }).map((_, idx) => (
            <div key={idx} className="fb-skeleton-block" style={{ height: 34 }} />
          ))}
        </div>
      ) : rows.length === 0 && !hasMomentum ? (
        <div className="fb-empty-state">
          <h3>No Statistics Available</h3>
          <p>Detailed match stats are not yet recorded for this fixture.</p>
        </div>
      ) : (
        <>
          <div className="fb-stats-teams-head">
            <span className="fb-stats-team-chip">
              <FootballCrest abbr={homeAbbr} name={homeName} color={homeColor} logo={homeLogo} size="sm" />
              <span>{homeAbbr}</span>
            </span>
            <span style={{ color: '#525252', fontSize: '0.68rem', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
              VS
            </span>
            <span className="fb-stats-team-chip">
              <span>{awayAbbr}</span>
              <FootballCrest abbr={awayAbbr} name={awayName} color={awayColor} logo={awayLogo} size="sm" />
            </span>
          </div>

          {hasMomentum && (
            <FootballMomentum game={game} momentum={momentum} events={game?.events} />
          )}

          {rows.length > 0 && (
          <div className="fb-stats-list">
            {rows.map((row) => {
              const homeNum = parseNumeric(row.home);
              const awayNum = parseNumeric(row.away);
              const total = Number.isFinite(homeNum) && Number.isFinite(awayNum) ? homeNum + awayNum : 0;
              const homePct = total > 0 ? Math.max(4, Math.min(100, (homeNum / total) * 100)) : 50;
              const awayPct = total > 0 ? Math.max(4, Math.min(100, (awayNum / total) * 100)) : 50;
              const homeLeads = Number.isFinite(homeNum) && Number.isFinite(awayNum) && homeNum > awayNum;
              const awayLeads = Number.isFinite(homeNum) && Number.isFinite(awayNum) && awayNum > homeNum;

              return (
                <div key={row.key} className={`fb-stat-row${row.key === 'xg' ? ' is-xg' : ''}`}>
                  <div className="fb-stat-values">
                    <span className={`fb-stat-val is-home ${homeLeads ? 'is-leader' : ''}`}>
                      {formatDisplay(row.home, row.suffix, row.decimals)}
                    </span>
                    <span className="fb-stat-label">{row.label}</span>
                    <span className={`fb-stat-val is-away ${awayLeads ? 'is-leader' : ''}`}>
                      {formatDisplay(row.away, row.suffix, row.decimals)}
                    </span>
                  </div>
                  <div className="fb-stat-bars" aria-hidden="true">
                    <div className="fb-stat-bar-track is-home">
                      <div
                        className={`fb-stat-bar-fill is-home ${homeLeads ? 'is-leader' : ''}`}
                        style={{ width: `${homePct}%` }}
                      />
                    </div>
                    <div className="fb-stat-bar-track is-away">
                      <div
                        className={`fb-stat-bar-fill is-away ${awayLeads ? 'is-leader' : ''}`}
                        style={{ width: `${awayPct}%` }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          )}
        </>
      )}
    </section>
  );
}

export default FootballMatchStats;
