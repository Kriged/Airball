/**
 * SportDefinition Registry
 * Central config for each sport. The UI reads this to decide which pages,
 * nav links, colors, labels, and features to expose.
 * Styled in black, charcoal black, and charcoal grey.
 */

export const SPORTS = {
  nba: {
    slug: 'nba',
    name: 'NBA',
    fullName: 'National Basketball Association',
    icon: '🏀',
    accentColor: '#f25912',
    accentGlow: 'transparent',
    secondaryColor: '#5c3e94',
    gradientFrom: '#211832',
    gradientTo: '#412b6b',
    eventLabel: 'Games',
    athleteLabel: 'Players',
    // Navigation items — focused Strangler Fig hierarchy
    navItems: [
      { label: 'Games', path: 'games', icon: '🏀' },
      { label: 'Standings', path: 'standings', icon: '📋' },
    ],
    // Feature flags
    hasTeams: true,
    hasStandings: true,
    hasRankings: false,
    hasAudio: true,
    eventType: 'game',
    // Position filters
    positions: ['All', 'PG', 'SG', 'SF', 'PF', 'C'],
    // Stat categories
    statCategories: ['Points', 'Rebounds', 'Assists', 'Steals', 'Blocks'],
    // Page subtitles
    subtitles: {
      home: 'Real-Time NBA Live Scores & Analytics',
      games: 'Daily finished games, schedules, and detailed box scores',
      standings: 'Conference and division standings with live records',
    },
    // Banner accent colors per page
    pageAccents: {
      games: '#211832',
      standings: '#211832',
    },
  },

  nfl: {
    slug: 'nfl',
    name: 'NFL',
    fullName: 'National Football League',
    icon: '🏈',
    accentColor: '#b7d894',
    accentGlow: 'transparent',
    secondaryColor: '#36415a',
    gradientFrom: '#202734',
    gradientTo: '#36415a',
    eventLabel: 'Games',
    athleteLabel: 'Players',
    navItems: [
      { label: 'Games', path: 'games', icon: '🏈' },
      { label: 'Standings', path: 'standings', icon: '📋' },
    ],
    hasTeams: true,
    hasStandings: true,
    hasRankings: false,
    hasAudio: false,
    eventType: 'game',
    positions: ['All', 'QB', 'RB', 'WR', 'TE', 'OL', 'DL', 'LB', 'CB', 'S', 'K', 'P'],
    statCategories: ['Passing', 'Rushing', 'Receiving', 'Sacks', 'Interceptions'],
    subtitles: {
      home: 'Real-Time NFL Scores, Drives & Analytics',
      games: 'Daily finished games, schedules, and detailed box scores',
      standings: 'Conference and division standings with live records',
    },
    pageAccents: {
      games: '#202734',
      standings: '#202734',
    },
  },

  football: {
    slug: 'football',
    name: 'FOOTBALL',
    fullName: 'World Football',
    icon: '⚽',
    accentColor: '#b0e4cc',
    accentGlow: 'transparent',
    secondaryColor: '#408a71',
    gradientFrom: '#091413',
    gradientTo: '#285a48',
    eventLabel: 'Games',
    athleteLabel: 'Players',
    navItems: [
      { label: 'Games', path: 'games', icon: '📅' },
      { label: 'Domestic', path: 'domestic', icon: '🏆' },
      { label: 'Europe', path: 'europe', icon: '⭐' },
    ],
    hasTeams: true,
    hasStandings: false,
    hasRankings: false,
    hasAudio: false,
    eventType: 'game',
    positions: ['All', 'GK', 'DEF', 'MID', 'FWD'],
    statCategories: ['Goals', 'Assists', 'xG', 'Key Passes', 'Tackles', 'Saves'],
    subtitles: {
      home: 'Live World Football Scores, Tables & Analytics',
      games: 'Daily fixtures, live match centers, and finished results across top competitions',
      domestic: 'Top 5 European domestic leagues — standings, fixtures, and form',
      europe: 'UEFA Champions League, Europa League, and Conference League coverage',
    },
    pageAccents: {
      games: '#091413',
      domestic: '#091413',
      europe: '#091413',
    },
  },

  ufc: {
    slug: 'ufc',
    name: 'UFC',
    fullName: 'Ultimate Fighting Championship',
    icon: '🥊',
    accentColor: '#dfd0b8',
    accentGlow: 'transparent',
    secondaryColor: '#948979',
    gradientFrom: '#222831',
    gradientTo: '#393e46',
    eventLabel: 'Events',
    athleteLabel: 'Fighters',
    navItems: [
      { label: 'Compare', path: 'compare', icon: '⚔️' },
      { label: 'Rankings', path: 'rankings', icon: '📋' },
    ],
    hasTeams: false,
    hasStandings: false,
    hasRankings: true,
    hasAudio: false,
    eventType: 'event',
    positions: ['All', 'Heavyweight', 'Light Heavyweight', 'Middleweight', 'Welterweight', 'Lightweight', 'Featherweight', 'Bantamweight', 'Flyweight', "Women's Featherweight", "Women's Bantamweight", "Women's Flyweight", "Women's Strawweight"],
    statCategories: ['Striking (SLpM)', 'Strike Accuracy', 'Takedowns', 'Takedown Defense', 'Submissions', 'Total Wins'],
    subtitles: {
      home: 'Live UFC Events, Fight Cards & Fighter Rankings',
      compare: 'Head-to-head Tale of the Tape and advantage analysis',
      rankings: "Official Men's and Women's Pound-for-Pound & Weight Class Rankings",
    },
    pageAccents: {
      compare: '#222831',
      rankings: '#222831',
    },
  },
};

/** Get sport config by slug, defaults to NBA */
export function getSportConfig(slug) {
  return SPORTS[slug?.toLowerCase()] || SPORTS.nba;
}

/** All available sport slugs */
export const SPORT_SLUGS = Object.keys(SPORTS);

/** Default sport */
export const DEFAULT_SPORT = 'nba';
