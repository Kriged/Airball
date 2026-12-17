import { useMemo, useState } from 'react';
import { RatingBadge, mergePlayerRating } from '../../features/ratings';
import './NFLBoxScoreAndDrives.css';

const BOX_CATEGORIES = [
  { key: 'all', label: 'All' },
  { key: 'passing', label: 'Passing' },
  { key: 'rushing', label: 'Rushing' },
  { key: 'receiving', label: 'Receiving' },
  { key: 'defense', label: 'Defense' },
];

const CATEGORY_TABLES = [
  {
    key: 'passing',
    title: 'Passing',
    columns: [
      { key: 'cmpAtt', label: 'CMP/ATT' },
      { key: 'yds', label: 'YDS', primary: true },
      { key: 'td', label: 'TD', primary: true },
      { key: 'int', label: 'INT' },
      { key: 'qbr', label: 'QBR' },
      { key: 'sck', label: 'SCK' },
    ],
  },
  {
    key: 'rushing',
    title: 'Rushing',
    columns: [
      { key: 'car', label: 'CAR' },
      { key: 'yds', label: 'YDS', primary: true },
      { key: 'avg', label: 'AVG' },
      { key: 'td', label: 'TD', primary: true },
      { key: 'lng', label: 'LNG' },
    ],
  },
  {
    key: 'receiving',
    title: 'Receiving',
    columns: [
      { key: 'rec', label: 'REC' },
      { key: 'tgts', label: 'TGTS' },
      { key: 'yds', label: 'YDS', primary: true },
      { key: 'avg', label: 'AVG' },
      { key: 'td', label: 'TD', primary: true },
      { key: 'lng', label: 'LNG' },
    ],
  },
  {
    key: 'defense',
    title: 'Defense',
    columns: [
      { key: 'tot', label: 'TOT', primary: true },
      { key: 'solo', label: 'SOLO' },
      { key: 'sck', label: 'SCK', primary: true },
      { key: 'tfl', label: 'TFL' },
      { key: 'int', label: 'INT' },
    ],
  },
];

function mapCategoryKey(raw) {
  const value = String(raw || '').trim().toLowerCase();
  if (!value) return null;
  if (value.includes('pass')) return 'passing';
  if (value.includes('rush')) return 'rushing';
  if (value.includes('receiv')) return 'receiving';
  if (value.includes('def')) return 'defense';
  return null;
}

function emptyTeamStats() {
  return { passing: [], rushing: [], receiving: [], defense: [] };
}

function populateFromCategoryArray(categories, target) {
  for (const cat of categories) {
    if (!cat || typeof cat !== 'object') continue;
    const key = mapCategoryKey(cat.name || cat.category || cat.statType || cat.label || cat.title);
    if (!key) continue;
    const rows = cat.athletes || cat.players || cat.rows || cat.stats || [];
    if (Array.isArray(rows) && rows.length > 0) {
      target[key].push(...rows);
    }
  }
}

function populateFromFlatPlayers(players, target) {
  for (const player of players) {
    if (!player || typeof player !== 'object') continue;
    const key = mapCategoryKey(player.statType || player.category || player.group || player.type);
    if (key) {
      target[key].push(player);
    }
  }
}

function matchesSide(item, side, game) {
  if (!item || typeof item !== 'object') return false;
  const itemSide = String(item.side || item.homeAway || '').trim().toLowerCase();
  if (itemSide) return itemSide === side;

  const targetAbbr = (side === 'away' ? game?.awayAbbr : game?.homeAbbr)?.toUpperCase();
  const targetName = (side === 'away' ? game?.away : game?.home)?.toUpperCase();
  const itemTeam = String(
    item.teamAbbr || item.abbr || item.team?.abbreviation || (typeof item.team === 'string' ? item.team : '') || ''
  )
    .trim()
    .toUpperCase();

  if (!itemTeam) return false;
  return itemTeam === targetAbbr || itemTeam === targetName;
}

function normalizeSideStats(boxScore, side, game) {
  const result = emptyTeamStats();
  if (!boxScore) return result;

  let sideNode = boxScore?.[side];
  if (!sideNode) {
    const abbrKey = side === 'away' ? game?.awayAbbr : game?.homeAbbr;
    if (abbrKey && boxScore?.[abbrKey]) {
      sideNode = boxScore[abbrKey];
    }
  }

  if (!sideNode && Array.isArray(boxScore?.teams)) {
    sideNode = boxScore.teams.find((t) => matchesSide(t, side, game));
  } else if (!sideNode && Array.isArray(boxScore)) {
    const teamMatch = boxScore.find((t) => matchesSide(t, side, game));
    if (teamMatch && (teamMatch.passing || teamMatch.rushing || teamMatch.receiving || teamMatch.defense || teamMatch.categories || teamMatch.players)) {
      sideNode = teamMatch;
    } else {
      const sideRows = boxScore.filter((row) => matchesSide(row, side, game));
      populateFromFlatPlayers(sideRows, result);
      return result;
    }
  }

  if (sideNode) {
    if (Array.isArray(sideNode)) {
      populateFromFlatPlayers(sideNode, result);
      return result;
    }

    if (typeof sideNode === 'object') {
      for (const key of ['passing', 'rushing', 'receiving', 'defense']) {
        const direct =
          sideNode[key] ||
          sideNode[key.charAt(0).toUpperCase() + key.slice(1)] ||
          (key === 'defense' ? sideNode.defensive || sideNode.Defensive : undefined);
        if (Array.isArray(direct)) {
          result[key].push(...direct);
        }
      }

      if (Array.isArray(sideNode.categories)) {
        populateFromCategoryArray(sideNode.categories, result);
      }

      if (Array.isArray(sideNode.players)) {
        populateFromFlatPlayers(sideNode.players, result);
      }
      return result;
    }
  }

  if (Array.isArray(boxScore?.categories)) {
    const matchingCats = boxScore.categories.filter((c) => matchesSide(c, side, game));
    populateFromCategoryArray(matchingCats, result);
  }

  if (Array.isArray(boxScore?.players)) {
    const matchingPlayers = boxScore.players.filter((p) => matchesSide(p, side, game));
    populateFromFlatPlayers(matchingPlayers, result);
  }

  return result;
}

function pickStat(row, keys) {
  if (!row || typeof row !== 'object') return undefined;
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== null && row[key] !== '') {
      return row[key];
    }
  }
  if (row.stats && typeof row.stats === 'object' && !Array.isArray(row.stats)) {
    for (const key of keys) {
      if (row.stats[key] !== undefined && row.stats[key] !== null && row.stats[key] !== '') {
        return row.stats[key];
      }
    }
  }
  return undefined;
}

function formatStatCell(categoryKey, colKey, player) {
  if (categoryKey === 'passing') {
    if (colKey === 'cmpAtt') {
      const combined = pickStat(player, ['cmpAtt', 'compAtt', 'cAtt', 'completionsAttempts']);
      if (combined !== undefined) return combined;
      const cmp = pickStat(player, ['completions', 'comp', 'cmp', 'passingCompletions']);
      const att = pickStat(player, ['attempts', 'att', 'passingAttempts']);
      if (cmp !== undefined || att !== undefined) return `${cmp ?? 0}/${att ?? 0}`;
      return '—';
    }
    if (colKey === 'yds') return pickStat(player, ['yds', 'passingYards', 'yards', 'passYds']) ?? '—';
    if (colKey === 'td') return pickStat(player, ['td', 'passingTouchdowns', 'touchdowns', 'passTd']) ?? '—';
    if (colKey === 'int') return pickStat(player, ['int', 'interceptions', 'ints', 'passInt']) ?? '—';
    if (colKey === 'qbr') return pickStat(player, ['qbr', 'rating', 'passerRating', 'rtg']) ?? '—';
    if (colKey === 'sck') return pickStat(player, ['sck', 'sacks', 'sacked', 'timesSacked']) ?? '—';
  }

  if (categoryKey === 'rushing') {
    const car = pickStat(player, ['car', 'carries', 'attempts', 'att', 'rushingAttempts']);
    const yds = pickStat(player, ['yds', 'rushingYards', 'yards', 'rushYds']);
    if (colKey === 'car') return car ?? '—';
    if (colKey === 'yds') return yds ?? '—';
    if (colKey === 'avg') {
      const avg = pickStat(player, ['avg', 'yardsPerCarry', 'yardsPerAttempt', 'ypc']);
      if (avg !== undefined) return avg;
      if (Number.isFinite(Number(yds)) && Number.isFinite(Number(car)) && Number(car) > 0) {
        return (Number(yds) / Number(car)).toFixed(1);
      }
      return '—';
    }
    if (colKey === 'td') return pickStat(player, ['td', 'rushingTouchdowns', 'touchdowns', 'rushTd']) ?? '—';
    if (colKey === 'lng') return pickStat(player, ['lng', 'long', 'longest', 'longRushing', 'rushLng']) ?? '—';
  }

  if (categoryKey === 'receiving') {
    const rec = pickStat(player, ['rec', 'receptions']);
    const yds = pickStat(player, ['yds', 'receivingYards', 'yards', 'recYds']);
    if (colKey === 'rec') return rec ?? '—';
    if (colKey === 'tgts') return pickStat(player, ['tgts', 'targets', 'tgt']) ?? '—';
    if (colKey === 'yds') return yds ?? '—';
    if (colKey === 'avg') {
      const avg = pickStat(player, ['avg', 'yardsPerReception', 'ypr']);
      if (avg !== undefined) return avg;
      if (Number.isFinite(Number(yds)) && Number.isFinite(Number(rec)) && Number(rec) > 0) {
        return (Number(yds) / Number(rec)).toFixed(1);
      }
      return '—';
    }
    if (colKey === 'td') return pickStat(player, ['td', 'receivingTouchdowns', 'touchdowns', 'recTd']) ?? '—';
    if (colKey === 'lng') return pickStat(player, ['lng', 'long', 'longest', 'longReceiving', 'recLng']) ?? '—';
  }

  if (categoryKey === 'defense') {
    if (colKey === 'tot') return pickStat(player, ['tot', 'tackles', 'totalTackles']) ?? '—';
    if (colKey === 'solo') return pickStat(player, ['solo', 'soloTackles']) ?? '—';
    if (colKey === 'sck') return pickStat(player, ['sck', 'sacks']) ?? '—';
    if (colKey === 'tfl') return pickStat(player, ['tfl', 'tacklesForLoss']) ?? '—';
    if (colKey === 'int') return pickStat(player, ['int', 'interceptions', 'ints']) ?? '—';
  }

  return '—';
}

function getPlayerName(player) {
  return (
    player?.name ||
    player?.displayName ||
    player?.shortName ||
    player?.playerName ||
    player?.athlete?.displayName ||
    'Unknown Player'
  );
}

function getPlayerMeta(player) {
  const pos = player?.position || player?.pos || player?.athlete?.position?.abbreviation;
  const jersey = player?.jersey ?? player?.num ?? player?.athlete?.jersey;
  return [pos, jersey !== undefined && jersey !== null && jersey !== '' ? `#${jersey}` : null]
    .filter(Boolean)
    .join(' • ');
}

function hasAnyTeamStats(teamStats) {
  return Boolean(
    teamStats.passing.length ||
      teamStats.rushing.length ||
      teamStats.receiving.length ||
      teamStats.defense.length
  );
}

function getPlayerId(player) {
  return player?.id ?? player?.player_id ?? player?.playerId ?? null;
}

export function NFLBoxScore({ game, boxScore, detailLoading, liveRatings = {}, lastDeltas = {} }) {
  const currentGameId = game?.id ?? null;
  const [sideSelection, setSideSelection] = useState({
    gameId: currentGameId,
    side: 'away',
    userPicked: false,
  });
  const [selectedCategory, setSelectedCategory] = useState('all');

  const resolvedBoxScore = boxScore ?? game?.boxScore;
  const awayStats = useMemo(() => normalizeSideStats(resolvedBoxScore, 'away', game), [resolvedBoxScore, game]);
  const homeStats = useMemo(() => normalizeSideStats(resolvedBoxScore, 'home', game), [resolvedBoxScore, game]);

  const resolvedSide = sideSelection.gameId === currentGameId ? sideSelection.side : 'away';
  const userPickedSide = sideSelection.gameId === currentGameId && sideSelection.userPicked;
  const awayHasStats = hasAnyTeamStats(awayStats);
  const homeHasStats = hasAnyTeamStats(homeStats);

  const selectedSide = !userPickedSide
    ? resolvedSide === 'away' && !awayHasStats && homeHasStats
      ? 'home'
      : resolvedSide === 'home' && !homeHasStats && awayHasStats
        ? 'away'
        : resolvedSide
    : resolvedSide;

  const activeTeamStats = selectedSide === 'away' ? awayStats : homeStats;
  const activeTeamLabel = selectedSide === 'away' ? game?.away || 'Away' : game?.home || 'Home';
  const anyStatsAvailable = awayHasStats || homeHasStats;
  const selectedSideHasStats = hasAnyTeamStats(activeTeamStats);

  const visibleTables = useMemo(() => {
    const tables =
      selectedCategory === 'all'
        ? CATEGORY_TABLES
        : CATEGORY_TABLES.filter((table) => table.key === selectedCategory);
    return tables.filter((table) => activeTeamStats[table.key].length > 0);
  }, [activeTeamStats, selectedCategory]);

  const isUpcoming = String(game?.status || '').toUpperCase() === 'UPCOMING';

  return (
    <div className="nfl-boxscore-wrapper">
      <div className="nfl-boxscore-toolbar">
        <div className="boxscore-team-toggle" role="tablist" aria-label="Select team box score">
          <button
            type="button"
            role="tab"
            aria-selected={selectedSide === 'away'}
            className={`boxscore-team-btn ${selectedSide === 'away' ? 'active' : ''}`}
            onClick={() =>
              setSideSelection({ gameId: currentGameId, side: 'away', userPicked: true })
            }
          >
            {game?.away || 'Away'}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={selectedSide === 'home'}
            className={`boxscore-team-btn ${selectedSide === 'home' ? 'active' : ''}`}
            onClick={() =>
              setSideSelection({ gameId: currentGameId, side: 'home', userPicked: true })
            }
          >
            {game?.home || 'Home'}
          </button>
        </div>

        <div className="nfl-boxscore-cat-pills" role="group" aria-label="Filter stat category">
          {BOX_CATEGORIES.map((cat) => (
            <button
              key={cat.key}
              type="button"
              className={`nfl-boxscore-cat-btn ${selectedCategory === cat.key ? 'active' : ''}`}
              onClick={() => setSelectedCategory(cat.key)}
            >
              {cat.label}
            </button>
          ))}
        </div>
      </div>

      {detailLoading && !anyStatsAvailable ? (
        <div className="glass-panel nfl-boxscore-state-card">
          <div className="nfl-state-spinner" aria-hidden="true" />
          <p className="nfl-state-title">Loading player statistics…</p>
          <p className="nfl-state-subtitle">Fetching passing, rushing, receiving, and defensive leaders.</p>
        </div>
      ) : !selectedSideHasStats ? (
        <div className="glass-panel nfl-boxscore-state-card">
          <div className="nfl-state-icon" aria-hidden="true">📊</div>
          <p className="nfl-state-title">
            {isUpcoming
              ? 'Box score will populate once kickoff begins'
              : 'No player statistics available yet'}
          </p>
          <p className="nfl-state-subtitle">
            {isUpcoming
              ? 'Real-time passing, rushing, receiving, and defensive stats will appear automatically.'
              : `No player stats have been recorded for ${activeTeamLabel} yet.`}
          </p>
        </div>
      ) : visibleTables.length === 0 ? (
        <div className="glass-panel nfl-boxscore-state-card">
          <div className="nfl-state-icon" aria-hidden="true">📋</div>
          <p className="nfl-state-title">No {selectedCategory} statistics available yet</p>
          <p className="nfl-state-subtitle">
            Switch categories or select All to view available stats for {activeTeamLabel}.
          </p>
        </div>
      ) : (
        <div className="nfl-boxscore-sections">
          {visibleTables.map((table) => {
            const rows = activeTeamStats[table.key];
            const hasAnyCir = rows.some((player) => {
              const pid = getPlayerId(player);
              return (
                (player?.cirRating !== undefined && player?.cirRating !== null) ||
                Boolean(pid != null && liveRatings?.[pid])
              );
            });

            return (
              <section key={table.key} className="glass-panel nfl-boxscore-section-card">
                <div className="nfl-boxscore-section-header">
                  <h3 className="nfl-boxscore-section-title">{table.title}</h3>
                  <span className="nfl-boxscore-section-count">
                    {rows.length} {rows.length === 1 ? 'player' : 'players'}
                  </span>
                </div>

                <div className="nfl-boxscore-table-scroll">
                  <table className="nfl-boxscore-table">
                    <thead>
                      <tr>
                        <th className="nfl-boxscore-player-cell">Player</th>
                        {hasAnyCir && <th>CIR</th>}
                        {table.columns.map((col) => (
                          <th key={col.key} className={col.primary ? 'nfl-stat-primary' : ''}>
                            {col.label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((player, idx) => {
                        const playerName = getPlayerName(player);
                        const playerMeta = getPlayerMeta(player);
                        const pid = getPlayerId(player);
                        const rowKey = pid || `${table.key}-${playerName}-${idx}`;
                        const hasCir = player?.cirRating !== undefined && player?.cirRating !== null;
                        const liveEntry = pid != null ? liveRatings?.[pid] : null;
                        const cirRatingData =
                          hasCir || liveEntry
                            ? mergePlayerRating(
                                hasCir ? player : { ...player, rating: undefined },
                                liveRatings,
                              )
                            : { has_participated: false, rating: null };

                        return (
                          <tr key={rowKey}>
                            <td className="nfl-boxscore-player-cell">
                              <span className="nfl-boxscore-player-name">{playerName}</span>
                              {playerMeta && (
                                <span className="nfl-boxscore-player-meta">{playerMeta}</span>
                              )}
                            </td>
                            {hasAnyCir && (
                              <td>
                                <RatingBadge
                                  ratingData={cirRatingData}
                                  playerName={playerName}
                                  lastDelta={pid != null ? lastDeltas?.[pid] : undefined}
                                  sport="nfl"
                                  size="sm"
                                />
                              </td>
                            )}
                            {table.columns.map((col) => (
                              <td
                                key={`${rowKey}-${col.key}`}
                                className={col.primary ? 'nfl-stat-primary' : ''}
                              >
                                {formatStatCell(table.key, col.key, player)}
                              </td>
                            ))}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

function parseQuarterNumber(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const text = String(raw).trim().toUpperCase();
  if (text === 'OT' || text.startsWith('OT')) return 5;
  const cleaned = text.replace(/^Q/, '');
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatQuarterBadge(raw) {
  const num = parseQuarterNumber(raw);
  if (num === null) return raw ? String(raw).toUpperCase() : 'Q—';
  if (num > 4) return num === 5 ? 'OT' : `${num - 4}OT`;
  return `Q${num}`;
}

function matchesPeriodFilter(rawQuarter, periodFilter) {
  if (periodFilter === 'ALL') return true;
  const num = parseQuarterNumber(rawQuarter);
  if (periodFilter === 'OT') return num !== null && num > 4;
  return num !== null && String(num) === periodFilter;
}

function getDriveQuarter(drive) {
  return drive?.quarter ?? drive?.period ?? drive?.start?.period?.number ?? drive?.startQuarter;
}

function getDriveResultClass(resultText) {
  const upper = String(resultText || '').toUpperCase();
  if (
    upper.includes('TOUCHDOWN') ||
    upper === 'TD' ||
    upper.includes('FIELD GOAL') ||
    upper === 'FG' ||
    upper.includes('SAFETY')
  ) {
    return 'scoring';
  }
  if (
    upper.includes('TURNOVER') ||
    upper.includes('INTERCEPTION') ||
    upper.includes('FUMBLE') ||
    upper.includes('INT') ||
    upper.includes('DOWNS') ||
    upper.includes('BLOCKED') ||
    upper.includes('MISSED')
  ) {
    return 'turnover';
  }
  return '';
}

export function NFLScoringDrives({ game }) {
  const [periodFilter, setPeriodFilter] = useState('ALL');
  const [viewMode, setViewMode] = useState('scoring');

  const scoringPlays = useMemo(
    () => (Array.isArray(game?.scoringSummary) ? game.scoringSummary : []),
    [game]
  );

  const drives = useMemo(() => {
    if (Array.isArray(game?.drives)) return game.drives;
    if (Array.isArray(game?.drives?.previous)) return game.drives.previous;
    return [];
  }, [game]);

  const hasOvertime = useMemo(() => {
    const scoringHasOt = scoringPlays.some((play) => {
      const q = parseQuarterNumber(play?.quarter);
      return q !== null && q > 4;
    });
    const drivesHaveOt = drives.some((drive) => {
      const q = parseQuarterNumber(getDriveQuarter(drive));
      return q !== null && q > 4;
    });
    return scoringHasOt || drivesHaveOt;
  }, [scoringPlays, drives]);

  const quarterFilters = ['ALL', ...(hasOvertime ? ['OT'] : []), '4', '3', '2', '1'];

  const filteredScoringPlays = useMemo(
    () => scoringPlays.filter((play) => matchesPeriodFilter(play?.quarter, periodFilter)),
    [scoringPlays, periodFilter]
  );

  const filteredDrives = useMemo(
    () => drives.filter((drive) => matchesPeriodFilter(getDriveQuarter(drive), periodFilter)),
    [drives, periodFilter]
  );

  const activeItems = viewMode === 'scoring' ? filteredScoringPlays : filteredDrives;
  const totalForMode = viewMode === 'scoring' ? scoringPlays.length : drives.length;
  const isUpcoming = String(game?.status || '').toUpperCase() === 'UPCOMING';

  return (
    <div className="nfl-drives-wrapper">
      <div className="glass-panel nfl-drives-filter-bar">
        <div className="nfl-pbp-periods" role="group" aria-label="Filter by quarter">
          <span className="nfl-pbp-periods-label">Period:</span>
          {quarterFilters.map((q) => (
            <button
              key={q}
              type="button"
              className={`nfl-pbp-q-btn ${periodFilter === q ? 'active' : ''}`}
              onClick={() => setPeriodFilter(q)}
            >
              {q === 'ALL' ? 'All' : q === 'OT' ? 'OT' : `Q${q}`}
            </button>
          ))}
        </div>

        <div className="nfl-drives-view-toggle" role="tablist" aria-label="Drives view mode">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'scoring'}
            className={`nfl-drives-view-btn ${viewMode === 'scoring' ? 'active' : ''}`}
            onClick={() => setViewMode('scoring')}
          >
            Scoring Plays
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'drives'}
            className={`nfl-drives-view-btn ${viewMode === 'drives' ? 'active' : ''}`}
            onClick={() => setViewMode('drives')}
          >
            All Drives
          </button>
        </div>
      </div>

      {activeItems.length === 0 ? (
        <div className="glass-panel nfl-drives-empty-card">
          <div className="nfl-state-icon" aria-hidden="true">🏈</div>
          <p className="nfl-state-title">
            {totalForMode === 0
              ? isUpcoming
                ? 'Scoring plays and drive logs will populate after kickoff'
                : viewMode === 'scoring'
                  ? 'No scoring plays recorded yet'
                  : 'No drive summaries available yet'
              : `No ${viewMode === 'scoring' ? 'scoring plays' : 'drives'} in ${
                  periodFilter === 'OT' ? 'OT' : `Q${periodFilter}`
                }`}
          </p>
          <p className="nfl-state-subtitle">
            {totalForMode > 0
              ? 'Select All or another quarter to view earlier possessions.'
              : 'Live drive results and scoring updates appear here as the game unfolds.'}
          </p>
        </div>
      ) : (
        <div className="glass-panel nfl-drives-timeline-box">
          {viewMode === 'scoring'
            ? filteredScoringPlays.map((play, idx) => {
                const qBadge = formatQuarterBadge(play?.quarter);
                const meta = [play?.team, play?.time].filter(Boolean).join(' • ');
                const hasScores =
                  play?.awayScore !== undefined &&
                  play?.awayScore !== null &&
                  play?.homeScore !== undefined &&
                  play?.homeScore !== null;
                const playKey =
                  play?.id ||
                  `${play?.quarter ?? ''}-${play?.time ?? ''}-${play?.team ?? ''}-${idx}`;

                return (
                  <article key={playKey} className="nfl-scoring-card">
                    <span className="nfl-quarter-badge">{qBadge}</span>
                    <div className="nfl-scoring-info">
                      {meta && <div className="nfl-scoring-meta">{meta}</div>}
                      <p className="nfl-scoring-text">{play?.text || play?.description || 'Scoring play'}</p>
                    </div>
                    <span className="nfl-score-pill">
                      {hasScores ? `${play.awayScore}-${play.homeScore}` : '—'}
                    </span>
                  </article>
                );
              })
            : filteredDrives.map((drive, idx) => {
                const rawQuarter = getDriveQuarter(drive);
                const qBadge = formatQuarterBadge(rawQuarter);
                const teamLabel =
                  drive?.teamAbbr ||
                  drive?.team?.abbreviation ||
                  (typeof drive?.team === 'string' ? drive.team : '') ||
                  'OFF';
                const resultLabel = drive?.result || drive?.displayResult || 'Drive';
                const resultClass = getDriveResultClass(resultLabel);
                const isScoringDrive = Boolean(drive?.isScore) || resultClass === 'scoring';

                const playsCount = drive?.playCount ?? drive?.plays;
                const yardsCount = drive?.yards ?? drive?.yds;
                const duration =
                  drive?.timeOfPossession || drive?.duration || drive?.elapsed?.displayValue;

                const summaryParts = [
                  playsCount !== undefined && playsCount !== null
                    ? `${playsCount} ${Number(playsCount) === 1 ? 'play' : 'plays'}`
                    : null,
                  yardsCount !== undefined && yardsCount !== null ? `${yardsCount} yds` : null,
                  duration || null,
                ].filter(Boolean);

                const startYard = drive?.startYardLine || drive?.start?.yardLineText || drive?.start?.text;
                const endYard = drive?.endYardLine || drive?.end?.yardLineText || drive?.end?.text;
                const yardlineText =
                  startYard && endYard
                    ? `${startYard} → ${endYard}`
                    : startYard
                      ? `Started at ${startYard}`
                      : null;

                const driveKey =
                  drive?.id ||
                  `${rawQuarter ?? ''}-${teamLabel}-${resultLabel}-${idx}`;

                return (
                  <article
                    key={driveKey}
                    className={`nfl-drive-card ${isScoringDrive ? 'scoring' : ''}`}
                  >
                    <span className="nfl-quarter-badge">{qBadge}</span>
                    <div className="nfl-drive-info">
                      <div className="nfl-drive-header-row">
                        <div className="nfl-drive-header-left">
                          <span className="nfl-drive-team">{teamLabel}</span>
                          <span className={`nfl-drive-result-badge ${resultClass}`}>
                            {resultLabel}
                          </span>
                        </div>
                        {summaryParts.length > 0 && (
                          <span className="nfl-drive-summary-stats">
                            {summaryParts.join(' • ')}
                          </span>
                        )}
                      </div>
                      {(drive?.description || drive?.text) && (
                        <p className="nfl-drive-desc">{drive.description || drive.text}</p>
                      )}
                      {yardlineText && (
                        <div className="nfl-drive-yardline">{yardlineText}</div>
                      )}
                    </div>
                  </article>
                );
              })}
        </div>
      )}
    </div>
  );
}
