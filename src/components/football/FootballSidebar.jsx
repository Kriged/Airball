import { Link } from 'react-router-dom';
import { RatingBadge, mergePlayerRating } from '../../features/ratings';
import LoadingState from '../LoadingState';
import FootballCrest from './FootballCrest';

/**
 * Top-rated football performers widget with CIR RatingBadge.
 * Clicking a player row opens the shared PlayerModal via `onSelectPlayer`.
 */
export function FootballTopPerformers({
  performers = [],
  liveRatings = {},
  lastDeltas = {},
  onSelectPlayer,
  sublabel = 'TOP RATED',
  loading = false,
}) {
  const rows = (Array.isArray(performers) ? performers : []).slice(0, 6);

  return (
    <section className="fb-card fb-card-padded" aria-label="Top performers">
      <div className="fb-card-header">
        <h3 className="fb-card-title">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="#b0e4cc" aria-hidden="true">
            <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
          </svg>
          <span>Top Performers</span>
        </h3>
        <span className="fb-card-sublabel">{sublabel}</span>
      </div>

      {loading ? (
        <LoadingState
          variant="table"
          count={4}
          showLabel={false}
          tone="football"
          label="Loading top performers..."
        />
      ) : rows.length === 0 ? (
        <div className="fb-empty-state" style={{ padding: '20px 10px' }}>
          <p>Top-rated players will appear once match ratings load.</p>
        </div>
      ) : (
        <div className="fb-performers-list">
          {rows.map((rawPlayer, idx) => {
            const p = mergePlayerRating(rawPlayer, liveRatings);
            const pid = p.id ?? p.player_id ?? p.playerId;
            const teamName = p.team || p.teamName || '';
            const teamAbbr = p.teamAbbr || (teamName ? teamName.slice(0, 3).toUpperCase() : 'FC');
            const pos = p.pos || p.position || '';
            const goals = Number(p.goals ?? p.g ?? 0);
            const assists = Number(p.assists ?? p.a ?? 0);
            const gaParts = [];
            if (goals > 0) gaParts.push(`${goals}G`);
            if (assists > 0) gaParts.push(`${assists}A`);

            return (
              <div
                key={pid ?? `perf-${idx}`}
                role="button"
                tabIndex={0}
                className="fb-performer-row"
                onClick={() => onSelectPlayer?.(p, teamName)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectPlayer?.(p, teamName);
                  }
                }}
              >
                <div className="fb-performer-left">
                  <FootballCrest
                    abbr={teamAbbr}
                    name={teamName}
                    color={p.color || p.teamColor || ''}
                    size="sm"
                  />
                  <div className="fb-performer-info">
                    <span className="fb-performer-name">{p.name || 'Player'}</span>
                    <div className="fb-performer-meta">
                      {[teamAbbr, pos].filter(Boolean).join(' · ') || 'Football'}
                    </div>
                  </div>
                </div>

                <div className="fb-performer-right">
                  {gaParts.length > 0 && (
                    <span className="fb-performer-ga">{gaParts.join(' ')}</span>
                  )}
                  <RatingBadge
                    ratingData={p}
                    playerName={p.name || ''}
                    lastDelta={pid != null ? lastDeltas?.[pid] : undefined}
                    sport="football"
                    size="sm"
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

/**
 * Compact top-6 league table widget linking to team pages and /football/domestic.
 */
export function FootballMiniTable({ table = [], leagueName = 'League Table', loading = false }) {
  const rows = (Array.isArray(table) ? table : []).slice(0, 6);

  return (
    <section className="fb-card fb-card-padded" aria-label={`${leagueName} mini table`}>
      <div className="fb-card-header">
        <h3 className="fb-card-title">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <line x1="3" y1="9" x2="21" y2="9" />
            <line x1="9" y1="21" x2="9" y2="9" />
          </svg>
          <span>{leagueName}</span>
        </h3>
        <span className="fb-card-sublabel">TOP 6</span>
      </div>

      {loading ? (
        <LoadingState
          variant="table"
          count={4}
          showLabel={false}
          tone="football"
          label={`Loading ${leagueName} standings...`}
        />
      ) : rows.length === 0 ? (
        <div className="fb-empty-state" style={{ padding: '20px 10px' }}>
          <p>Standings data is currently unavailable.</p>
        </div>
      ) : (
        <div className="fb-mini-table-wrap">
          <table className="fb-mini-table">
            <thead>
              <tr>
                <th>#</th>
                <th className="is-left">Club</th>
                <th>P</th>
                <th>GD</th>
                <th>Pts</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, idx) => {
                const pos = row.pos ?? row.position ?? row.rank ?? idx + 1;
                const teamName = row.team || row.teamName || row.name || 'Club';
                const teamAbbr = row.abbr || row.teamAbbr || teamName.slice(0, 3).toUpperCase();
                const teamSlug =
                  row.teamSlug ||
                  row.slug ||
                  String(teamName).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
                const played = row.played ?? row.mp ?? row.p ?? 0;
                const gd = Number(row.gd ?? row.goalDiff ?? row.goalDifference ?? 0);
                const pts = row.pts ?? row.points ?? 0;

                return (
                  <tr key={teamSlug || idx}>
                    <td className={`fb-mini-table-pos ${pos <= 4 ? 'is-top' : ''}`}>{pos}</td>
                    <td className="is-left">
                      <Link to={`/football/teams/${teamSlug}`} className="fb-mini-table-team-link">
                        <FootballCrest
                          abbr={teamAbbr}
                          name={teamName}
                          color={row.color || row.teamColor || ''}
                          logo={row.logo || ''}
                          size="sm"
                        />
                        <span>{row.shortName || teamAbbr}</span>
                      </Link>
                    </td>
                    <td>{played}</td>
                    <td>{gd > 0 ? `+${gd}` : gd}</td>
                    <td className="fb-mini-table-pts">{pts}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="fb-mini-table-footer">
        <Link to="/football/domestic" className="fb-view-all-link">
          View Full Table →
        </Link>
      </div>
    </section>
  );
}
