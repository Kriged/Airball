// @vitest-environment jsdom
import { render, screen, fireEvent, cleanup, act, within } from '@testing-library/react';
import { describe, expect, it, afterEach, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import NFLHome from '../../src/pages/nfl/NFLHome';
import { SportProvider } from '../../src/context/SportContext';
import { TimezoneProvider } from '../../src/context/TimezoneContext';
import { clearCache } from '../../src/utils/cache';

afterEach(() => {
  cleanup();
  clearCache();
  localStorage.clear();
  sessionStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function renderNFLHome() {
  return render(
    <MemoryRouter initialEntries={['/nfl']}>
      <SportProvider>
        <TimezoneProvider>
          <NFLHome />
        </TimezoneProvider>
      </SportProvider>
    </MemoryRouter>
  );
}

function jsonResponse(payload, ok = true, status = 200) {
  return Promise.resolve({
    ok,
    status,
    json: async () => payload,
  });
}

async function flushTimersAndEffects(ms = 25) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

function buildSampleGames() {
  const liveGame = {
    id: 'nfl-live-1',
    status: 'LIVE',
    quarter: 'Q3',
    time: '06:42',
    away: 'Kansas City Chiefs',
    home: 'Buffalo Bills',
    awayAbbr: 'KC',
    homeAbbr: 'BUF',
    awayScore: 24,
    homeScore: 21,
    awayConference: 'AFC',
    homeConference: 'AFC',
    awayRecord: '11-2',
    homeRecord: '10-3',
    awayQuarters: [7, 10, 7, 0],
    homeQuarters: [7, 7, 7, 0],
    broadcast: 'CBS',
    arena: 'Highmark Stadium',
    currentDrive: {
      team: 'KC',
      startYardLine: 25,
      currentYardLine: 68,
      playCount: 7,
      yards: 43,
      description: 'Mahomes pass to Kelce for 18 yards to BUF 32',
      summary: '7 plays, 43 yds, 3:45',
    },
    situation: {
      possession: 'KC',
      downDistanceText: '2nd & 4 at BUF 32',
    },
  };

  const finalGame = {
    id: 'nfl-final-1',
    status: 'FINAL',
    away: 'Philadelphia Eagles',
    home: 'Dallas Cowboys',
    awayAbbr: 'PHI',
    homeAbbr: 'DAL',
    awayScore: 31,
    homeScore: 17,
    awayConference: 'NFC',
    homeConference: 'NFC',
    awayRecord: '11-2',
    homeRecord: '6-7',
    awayQuarters: [7, 10, 7, 7],
    homeQuarters: [3, 7, 0, 7],
    broadcast: 'FOX',
    arena: 'AT&T Stadium',
  };

  const upcomingGame1 = {
    id: 'nfl-up-1',
    status: 'UPCOMING',
    away: 'Baltimore Ravens',
    home: 'Cincinnati Bengals',
    awayAbbr: 'BAL',
    homeAbbr: 'CIN',
    awayConference: 'AFC',
    homeConference: 'AFC',
    awayRecord: '9-4',
    homeRecord: '6-7',
    date: '2026-12-20T18:00:00Z',
    broadcast: 'NBC',
    arena: 'Paycor Stadium',
  };

  const upcomingGame2 = {
    id: 'nfl-up-2',
    status: 'UPCOMING',
    away: 'Detroit Lions',
    home: 'Green Bay Packers',
    awayAbbr: 'DET',
    homeAbbr: 'GB',
    awayConference: 'NFC',
    homeConference: 'NFC',
    awayRecord: '12-1',
    homeRecord: '9-4',
    date: '2026-12-20T21:25:00Z',
    broadcast: 'FOX',
    arena: 'Lambeau Field',
  };

  return { liveGame, finalGame, upcomingGame1, upcomingGame2 };
}

function buildLiveGameDetail(id = 'nfl-live-1') {
  return {
    id,
    status: 'LIVE',
    away: 'Kansas City Chiefs',
    home: 'Buffalo Bills',
    awayAbbr: 'KC',
    homeAbbr: 'BUF',
    awayScore: 24,
    homeScore: 21,
    awayQuarters: [7, 10, 7, 0],
    homeQuarters: [7, 7, 7, 0],
    teamStats: {
      totalYards: { away: 382, home: 344 },
      passingYards: { away: 268, home: 235 },
      rushingYards: { away: 114, home: 109 },
      rows: [
        { label: 'Total Yards', away: 382, home: 344 },
        { label: 'Passing Yards', away: 268, home: 235 },
        { label: 'Rushing Yards', away: 114, home: 109 },
        { label: 'First Downs', away: 22, home: 19 },
        { label: '3rd Down Efficiency', away: '7-12', home: '5-11' },
        { label: 'Turnovers', away: 0, home: 1 },
        { label: 'Time of Possession', away: '31:15', home: '28:45' },
      ],
    },
    boxScore: {
      away: {
        passing: [
          { id: 'p-kc-1', name: 'Patrick Mahomes', pos: 'QB', jersey: '15', cmpAtt: '24/33', yds: 268, td: 2, int: 0, qbr: '112.4', sck: 1 },
        ],
        rushing: [
          { id: 'p-kc-2', name: 'Isiah Pacheco', pos: 'RB', jersey: '10', car: 18, yds: 92, avg: '5.1', td: 1, lng: 24 },
        ],
        receiving: [
          { id: 'p-kc-3', name: 'Travis Kelce', pos: 'TE', jersey: '87', rec: 8, tgts: 10, yds: 112, avg: '14.0', td: 1, lng: 29 },
        ],
        defense: [
          { id: 'p-kc-4', name: 'Chris Jones', pos: 'DT', jersey: '95', tot: 6, solo: 4, sck: 1.5, tfl: 2, int: 0 },
        ],
      },
      home: {
        passing: [
          { id: 'p-buf-1', name: 'Josh Allen', pos: 'QB', jersey: '17', cmpAtt: '21/32', yds: 235, td: 2, int: 1, qbr: '95.8', sck: 2 },
        ],
        rushing: [
          { id: 'p-buf-2', name: 'James Cook', pos: 'RB', jersey: '4', car: 15, yds: 78, avg: '5.2', td: 1, lng: 19 },
        ],
        receiving: [
          { id: 'p-buf-3', name: 'Khalil Shakir', pos: 'WR', jersey: '10', rec: 7, tgts: 9, yds: 94, avg: '13.4', td: 1, lng: 27 },
        ],
        defense: [
          { id: 'p-buf-4', name: 'Matt Milano', pos: 'LB', jersey: '58', tot: 9, solo: 6, sck: 0, tfl: 1, int: 0 },
        ],
      },
    },
    scoringSummary: [
      { id: 'sc-1', quarter: 1, time: '09:12', team: 'KC', text: 'Isiah Pacheco 8 yd Rush TD', awayScore: 7, homeScore: 0 },
      { id: 'sc-2', quarter: 2, time: '04:55', team: 'BUF', text: 'Khalil Shakir 22 yd Pass TD from Josh Allen', awayScore: 10, homeScore: 14 },
      { id: 'sc-3', quarter: 3, time: '08:30', team: 'KC', text: 'Travis Kelce 15 yd Pass TD from Patrick Mahomes', awayScore: 24, homeScore: 21 },
    ],
    drives: [
      { id: 'dr-1', quarter: 1, teamAbbr: 'KC', result: 'TOUCHDOWN', isScore: true, playCount: 9, yards: 75, timeOfPossession: '4:48', startYardLine: 'KC 25', endYardLine: 'BUF Endzone', description: 'Opening touchdown drive capped by Pacheco rush' },
      { id: 'dr-2', quarter: 2, teamAbbr: 'BUF', result: 'PUNT', isScore: false, playCount: 4, yards: 14, timeOfPossession: '2:10', startYardLine: 'BUF 20', endYardLine: 'BUF 34', description: 'Three-and-out forced by Chiefs defense' },
      { id: 'dr-3', quarter: 2, teamAbbr: 'BUF', result: 'TOUCHDOWN', isScore: true, playCount: 6, yards: 68, timeOfPossession: '3:05', startYardLine: 'BUF 32', endYardLine: 'KC Endzone', description: 'Josh Allen connects with Shakir before halftime' },
    ],
    topPerformers: {
      passing: [
        { name: 'Patrick Mahomes', team: 'KC', pos: 'QB', yards: 268, tds: 2, summary: '24/33, 268 YDS, 2 TD' },
      ],
      rushing: [
        { name: 'Isiah Pacheco', team: 'KC', pos: 'RB', yards: 92, tds: 1, summary: '18 CAR, 92 YDS, 1 TD' },
      ],
      receiving: [
        { name: 'Travis Kelce', team: 'KC', pos: 'TE', yards: 112, tds: 1, summary: '8 REC, 112 YDS, 1 TD' },
      ],
    },
  };
}

describe('NFLHome Match Center', () => {
  it('renders Recent/Upcoming switcher and filter pills, and loads /api/nfl/games/matchcenter', async () => {
    vi.useFakeTimers();
    const { liveGame, finalGame, upcomingGame1 } = buildSampleGames();

    globalThis.fetch = vi.fn((url) => {
      if (url.includes('/api/nfl/games/matchcenter')) {
        return jsonResponse({
          recent: [liveGame, finalGame],
          upcoming: [upcomingGame1],
        });
      }
      if (url.includes(`/api/nfl/games/${liveGame.id}`)) {
        return jsonResponse(buildLiveGameDetail(liveGame.id));
      }
      if (url.includes('/api/nfl/standings')) {
        return jsonResponse({ AFC: [], NFC: [] });
      }
      if (url.includes('/api/nfl/stats/leaders')) {
        return jsonResponse({});
      }
      if (url.includes('/api/nfl/teams/logos')) {
        return jsonResponse({});
      }
      if (url.includes('/api/nfl/team/')) {
        return jsonResponse({ abbr: 'KC', wins: 11, losses: 2 });
      }
      return jsonResponse({});
    });

    const { container } = renderNFLHome();
    await flushTimersAndEffects();

    const fetchUrls = globalThis.fetch.mock.calls.map(([u]) => u);
    expect(fetchUrls.some((u) => u.includes('/api/nfl/games/matchcenter'))).toBe(true);

    const recentBtn = document.getElementById('nfl-block-recent');
    const upcomingBtn = document.getElementById('nfl-block-upcoming');
    expect(recentBtn).not.toBeNull();
    expect(upcomingBtn).not.toBeNull();
    expect(recentBtn.classList.contains('active')).toBe(true);
    expect(within(recentBtn).getByText('Recent Matches')).toBeDefined();
    expect(within(recentBtn).getByText('(2)')).toBeDefined();
    expect(within(upcomingBtn).getByText('Upcoming Matches')).toBeDefined();
    expect(within(upcomingBtn).getByText('(1)')).toBeDefined();

    const filterGroup = screen.getByRole('group', { name: 'Match filters' });
    expect(within(filterGroup).getByRole('button', { name: 'All (2)' })).toBeDefined();
    expect(within(filterGroup).getByRole('button', { name: 'Live (1)' })).toBeDefined();
    expect(within(filterGroup).getByRole('button', { name: 'AFC' })).toBeDefined();
    expect(within(filterGroup).getByRole('button', { name: 'NFC' })).toBeDefined();

    const carousel = container.querySelector('.scoreboard-list');
    expect(within(carousel).getByText('Kansas City Chiefs')).toBeDefined();
    expect(within(carousel).getByText('Philadelphia Eagles')).toBeDefined();
    expect(within(carousel).queryByText('Baltimore Ravens')).toBeNull();
  });

  it('shows full scores, quarter line score (Q1..Q4, T), and yards & team stats on default Overview & Yards tab without clicking', async () => {
    vi.useFakeTimers();
    const { liveGame, finalGame } = buildSampleGames();

    globalThis.fetch = vi.fn((url) => {
      if (url.includes('/api/nfl/games/matchcenter')) {
        return jsonResponse({ recent: [liveGame, finalGame], upcoming: [] });
      }
      if (url.includes(`/api/nfl/games/${liveGame.id}`)) {
        return jsonResponse(buildLiveGameDetail(liveGame.id));
      }
      if (url.includes('/api/nfl/standings')) {
        return jsonResponse({
          AFC: [{ abbr: 'KC', team: 'Kansas City Chiefs', rank: 1, wins: 11, losses: 2, ties: 0, pct: '.846', streak: 'W3' }],
          NFC: [],
        });
      }
      if (url.includes('/api/nfl/stats/leaders')) return jsonResponse({});
      if (url.includes('/api/nfl/teams/logos')) return jsonResponse({});
      if (url.includes('/api/nfl/team/')) return jsonResponse({});
      return jsonResponse({});
    });

    const { container } = renderNFLHome();
    await flushTimersAndEffects();

    // Overview & Yards tab is selected by default
    const overviewTab = document.getElementById('nfl-tab-overview');
    expect(overviewTab.getAttribute('aria-selected')).toBe('true');

    // Scorebug hero displays teams, full scores, and quarter line score (Q1..Q4, OT, T)
    const hero = container.querySelector('.nfl-scorebug-hero');
    expect(hero).not.toBeNull();
    expect(within(hero).getByRole('heading', { name: 'Kansas City Chiefs' })).toBeDefined();
    expect(within(hero).getByRole('heading', { name: 'Buffalo Bills' })).toBeDefined();
    expect(within(hero).getByText('KC by 3')).toBeDefined();

    const numbersRow = container.querySelector('.nfl-scorebug-numbers-row');
    expect(within(numbersRow).getByText('24')).toBeDefined();
    expect(within(numbersRow).getByText('21')).toBeDefined();

    const lineScoreTable = container.querySelector('.nfl-scorebug-linescore-table');
    expect(lineScoreTable).not.toBeNull();
    for (const colHeader of ['Q1', 'Q2', 'Q3', 'Q4', 'OT', 'T']) {
      expect(within(lineScoreTable).getByText(colHeader)).toBeDefined();
    }
    expect(within(lineScoreTable).getByText('10')).toBeDefined();
    expect(within(lineScoreTable).getByText('24')).toBeDefined();
    expect(within(lineScoreTable).getByText('21')).toBeDefined();

    // Yards & Efficiency team stats render immediately without switching tabs
    const yardsSection = screen.getByRole('region', { name: 'Team yards and efficiency comparison' });
    expect(within(yardsSection).getByText('Yards & Efficiency: KC vs BUF')).toBeDefined();
    expect(within(yardsSection).getAllByText('Total Yards').length).toBeGreaterThan(0);
    expect(within(yardsSection).getAllByText('Passing Yards').length).toBeGreaterThan(0);
    expect(within(yardsSection).getAllByText('Rushing Yards').length).toBeGreaterThan(0);
    expect(within(yardsSection).getByText('First Downs')).toBeDefined();
    expect(within(yardsSection).getByText('3rd Down Efficiency')).toBeDefined();
    expect(within(yardsSection).getByText('Time of Possession')).toBeDefined();
    expect(within(yardsSection).getAllByText('382').length).toBeGreaterThan(0);
    expect(within(yardsSection).getAllByText('344').length).toBeGreaterThan(0);
    expect(within(yardsSection).getByText('31:15')).toBeDefined();
  });

  it('switches to Upcoming Matches, selects first upcoming game, and renders Matchup Preview & Season Stats via /api/nfl/team/:abbr/info', async () => {
    vi.useFakeTimers();
    const { liveGame, upcomingGame1, upcomingGame2 } = buildSampleGames();

    globalThis.fetch = vi.fn((url) => {
      if (url.includes('/api/nfl/games/matchcenter')) {
        return jsonResponse({
          recent: [liveGame],
          upcoming: [upcomingGame1, upcomingGame2],
        });
      }
      if (url.includes(`/api/nfl/games/${liveGame.id}`)) {
        return jsonResponse(buildLiveGameDetail(liveGame.id));
      }
      if (url.includes(`/api/nfl/games/${upcomingGame1.id}`)) {
        return jsonResponse({ ...upcomingGame1 });
      }
      if (url.includes('/api/nfl/team/BAL/info')) {
        return jsonResponse({
          abbr: 'BAL',
          name: 'Baltimore Ravens',
          wins: 9,
          losses: 4,
          ties: 0,
          pct: '.692',
          streak: 'W2',
          pf: 392,
          pa: 280,
          conference: 'AFC',
          rank: 3,
        });
      }
      if (url.includes('/api/nfl/team/CIN/info')) {
        return jsonResponse({
          abbr: 'CIN',
          name: 'Cincinnati Bengals',
          wins: 6,
          losses: 7,
          ties: 0,
          pct: '.462',
          streak: 'L1',
          pf: 341,
          pa: 356,
          conference: 'AFC',
          rank: 9,
        });
      }
      if (url.includes('/api/nfl/team/')) {
        return jsonResponse({ abbr: 'KC', wins: 11, losses: 2 });
      }
      if (url.includes('/api/nfl/standings')) return jsonResponse({ AFC: [], NFC: [] });
      if (url.includes('/api/nfl/stats/leaders')) return jsonResponse({});
      if (url.includes('/api/nfl/teams/logos')) return jsonResponse({});
      return jsonResponse({});
    });

    const { container } = renderNFLHome();
    await flushTimersAndEffects();

    // Switch to Upcoming Matches
    fireEvent.click(document.getElementById('nfl-block-upcoming'));
    await flushTimersAndEffects();

    expect(screen.getByText('NFL Schedule • Upcoming Matches')).toBeDefined();

    // Carousel updated to upcoming games; first upcoming game selected
    const carousel = container.querySelector('.scoreboard-list');
    expect(within(carousel).queryByText('Kansas City Chiefs')).toBeNull();
    expect(within(carousel).getByText('Baltimore Ravens')).toBeDefined();
    expect(within(carousel).getByText('Detroit Lions')).toBeDefined();

    const firstUpcomingCard = document.getElementById(`match-card-${upcomingGame1.id}`);
    expect(firstUpcomingCard.getAttribute('aria-pressed')).toBe('true');

    // Scorebug displays upcoming game
    const hero = container.querySelector('.nfl-scorebug-hero');
    expect(within(hero).getByText('UPCOMING')).toBeDefined();
    expect(within(hero).getByText('Baltimore Ravens')).toBeDefined();
    expect(within(hero).getByText('Cincinnati Bengals')).toBeDefined();

    // /api/nfl/team/:abbr/info called for both away and home teams
    const fetchUrls = globalThis.fetch.mock.calls.map(([u]) => u);
    expect(fetchUrls.some((u) => u.includes('/api/nfl/team/BAL/info'))).toBe(true);
    expect(fetchUrls.some((u) => u.includes('/api/nfl/team/CIN/info'))).toBe(true);

    // Matchup Preview & Season Stats rendered
    const previewSection = screen.getByRole('region', { name: 'Matchup preview and season stats' });
    expect(within(previewSection).getByText('Matchup Preview & Season Stats')).toBeDefined();
    expect(within(previewSection).getByText('Pre-Kickoff')).toBeDefined();
    expect(within(previewSection).getByText('9-4')).toBeDefined();
    expect(within(previewSection).getByText('6-7')).toBeDefined();
    expect(within(previewSection).getByText('392')).toBeDefined();
    expect(within(previewSection).getByText('356')).toBeDefined();
    expect(within(previewSection).getByText('Points For (Season)')).toBeDefined();
    expect(within(previewSection).getByText('Points Against (Lower Better)')).toBeDefined();
  });

  it('switches active game inline on carousel click without navigating away and ignores stale /api/nfl/games/:id responses', async () => {
    vi.useFakeTimers();
    const { liveGame, finalGame } = buildSampleGames();

    let resolveStaleG1;
    let g1DetailCalls = 0;

    globalThis.fetch = vi.fn((url) => {
      if (url.includes('/api/nfl/games/matchcenter')) {
        return jsonResponse({ recent: [liveGame, finalGame], upcoming: [] });
      }
      if (url.includes(`/api/nfl/games/${liveGame.id}`)) {
        g1DetailCalls += 1;
        if (g1DetailCalls === 1) {
          return new Promise((resolve) => {
            resolveStaleG1 = () =>
              resolve({
                ok: true,
                status: 200,
                json: async () => ({
                  ...buildLiveGameDetail(liveGame.id),
                  teamStats: {
                    totalYards: { away: 999, home: 888 },
                    passingYards: { away: 777, home: 666 },
                    rushingYards: { away: 222, home: 222 },
                    rows: [{ label: 'Stale G1 Stat', away: 999, home: 888 }],
                  },
                }),
              });
          });
        }
        return jsonResponse(buildLiveGameDetail(liveGame.id));
      }
      if (url.includes(`/api/nfl/games/${finalGame.id}`)) {
        return jsonResponse({
          id: finalGame.id,
          status: 'FINAL',
          away: finalGame.away,
          home: finalGame.home,
          awayAbbr: finalGame.awayAbbr,
          homeAbbr: finalGame.homeAbbr,
          awayScore: 31,
          homeScore: 17,
          awayQuarters: [7, 10, 7, 7],
          homeQuarters: [3, 7, 0, 7],
          teamStats: {
            totalYards: { away: 445, home: 298 },
            passingYards: { away: 270, home: 215 },
            rushingYards: { away: 175, home: 83 },
            rows: [
              { label: 'Total Yards', away: 445, home: 298 },
              { label: 'First Downs', away: 25, home: 16 },
            ],
          },
        });
      }
      if (url.includes('/api/nfl/standings')) return jsonResponse({ AFC: [], NFC: [] });
      if (url.includes('/api/nfl/stats/leaders')) return jsonResponse({});
      if (url.includes('/api/nfl/teams/logos')) return jsonResponse({});
      if (url.includes('/api/nfl/team/')) return jsonResponse({});
      return jsonResponse({});
    });

    const { container } = renderNFLHome();
    await flushTimersAndEffects();

    // First game is selected while its detail fetch is still pending
    expect(document.getElementById(`match-card-${liveGame.id}`).getAttribute('aria-pressed')).toBe('true');

    // Click second game in carousel while first game's detail fetch is still pending
    fireEvent.click(document.getElementById(`match-card-${finalGame.id}`));
    await flushTimersAndEffects();

    // Switched inline without navigating away (subnav & carousel remain present)
    expect(document.getElementById('nfl-block-recent')).not.toBeNull();
    expect(document.getElementById(`match-card-${finalGame.id}`).getAttribute('aria-pressed')).toBe('true');
    const hero = container.querySelector('.nfl-scorebug-hero');
    expect(within(hero).getByRole('heading', { name: 'Philadelphia Eagles' })).toBeDefined();
    expect(within(hero).getByRole('heading', { name: 'Dallas Cowboys' })).toBeDefined();
    expect(within(hero).getByText('PHI by 14')).toBeDefined();

    const yardsSection = screen.getByRole('region', { name: 'Team yards and efficiency comparison' });
    expect(within(yardsSection).getByText('Yards & Efficiency: PHI vs DAL')).toBeDefined();
    expect(within(yardsSection).getAllByText('445').length).toBeGreaterThan(0);

    // Resolve the stale g1 response — must NOT overwrite active g2 or pollute g1 cache
    await act(async () => {
      resolveStaleG1();
    });
    await flushTimersAndEffects(10);

    expect(within(yardsSection).getByText('Yards & Efficiency: PHI vs DAL')).toBeDefined();
    expect(screen.queryByText('Stale G1 Stat')).toBeNull();
    expect(screen.queryByText('999')).toBeNull();

    // Switch back to g1 to verify fresh detail loads cleanly and stale payload was ignored
    fireEvent.click(document.getElementById(`match-card-${liveGame.id}`));
    await flushTimersAndEffects();

    const updatedYardsSection = screen.getByRole('region', { name: 'Team yards and efficiency comparison' });
    expect(within(updatedYardsSection).getByText('Yards & Efficiency: KC vs BUF')).toBeDefined();
    expect(within(updatedYardsSection).getAllByText('382').length).toBeGreaterThan(0);
    expect(screen.queryByText('Stale G1 Stat')).toBeNull();
  });

  it('switches Match Center tabs: Player Box Score (Passing/Rushing/Receiving/Defense) and Scoring & Drives with quarter filter', async () => {
    vi.useFakeTimers();
    const { liveGame } = buildSampleGames();

    globalThis.fetch = vi.fn((url) => {
      if (url.includes('/api/nfl/games/matchcenter')) {
        return jsonResponse({ recent: [liveGame], upcoming: [] });
      }
      if (url.includes(`/api/nfl/games/${liveGame.id}`)) {
        return jsonResponse(buildLiveGameDetail(liveGame.id));
      }
      if (url.includes('/api/nfl/standings')) return jsonResponse({ AFC: [], NFC: [] });
      if (url.includes('/api/nfl/stats/leaders')) return jsonResponse({});
      if (url.includes('/api/nfl/teams/logos')) return jsonResponse({});
      if (url.includes('/api/nfl/team/')) return jsonResponse({});
      return jsonResponse({});
    });

    const { container } = renderNFLHome();
    await flushTimersAndEffects();

    // Switch to Player Box Score tab
    fireEvent.click(document.getElementById('nfl-tab-boxscore'));
    expect(document.getElementById('nfl-tab-boxscore').getAttribute('aria-selected')).toBe('true');

    const boxSections = container.querySelector('.nfl-boxscore-sections');
    expect(boxSections).not.toBeNull();
    for (const heading of ['Passing', 'Rushing', 'Receiving', 'Defense']) {
      expect(within(boxSections).getByRole('heading', { name: heading })).toBeDefined();
    }
    expect(within(boxSections).getByText('Patrick Mahomes')).toBeDefined();
    expect(within(boxSections).getByText('Isiah Pacheco')).toBeDefined();
    expect(within(boxSections).getByText('Travis Kelce')).toBeDefined();
    expect(within(boxSections).getByText('Chris Jones')).toBeDefined();

    // Toggle to Home team box score
    const teamToggle = screen.getByRole('tablist', { name: 'Select team box score' });
    fireEvent.click(within(teamToggle).getByRole('tab', { name: 'Buffalo Bills' }));
    expect(within(container.querySelector('.nfl-boxscore-sections')).getByText('Josh Allen')).toBeDefined();
    expect(within(container.querySelector('.nfl-boxscore-sections')).getByText('Matt Milano')).toBeDefined();

    // Filter box score to Rushing only
    const catGroup = screen.getByRole('group', { name: 'Filter stat category' });
    fireEvent.click(within(catGroup).getByRole('button', { name: 'Rushing' }));
    expect(within(container.querySelector('.nfl-boxscore-sections')).getByText('James Cook')).toBeDefined();
    expect(within(container.querySelector('.nfl-boxscore-sections')).queryByText('Josh Allen')).toBeNull();

    // Switch to Scoring & Drives tab
    fireEvent.click(document.getElementById('nfl-tab-drives'));
    expect(document.getElementById('nfl-tab-drives').getAttribute('aria-selected')).toBe('true');

    const timeline = container.querySelector('.nfl-drives-timeline-box');
    expect(timeline).not.toBeNull();
    expect(within(timeline).getByText('Isiah Pacheco 8 yd Rush TD')).toBeDefined();
    expect(within(timeline).getByText('Khalil Shakir 22 yd Pass TD from Josh Allen')).toBeDefined();
    expect(within(timeline).getByText('Travis Kelce 15 yd Pass TD from Patrick Mahomes')).toBeDefined();

    // Filter scoring plays by Q2
    const quarterGroup = screen.getByRole('group', { name: 'Filter by quarter' });
    fireEvent.click(within(quarterGroup).getByRole('button', { name: 'Q2' }));
    expect(within(timeline).getByText('Khalil Shakir 22 yd Pass TD from Josh Allen')).toBeDefined();
    expect(within(timeline).queryByText('Isiah Pacheco 8 yd Rush TD')).toBeNull();
    expect(within(timeline).queryByText('Travis Kelce 15 yd Pass TD from Patrick Mahomes')).toBeNull();

    // Reset to All and switch to All Drives sub-tab
    fireEvent.click(within(quarterGroup).getByRole('button', { name: 'All' }));
    const drivesModeTabs = screen.getByRole('tablist', { name: 'Drives view mode' });
    fireEvent.click(within(drivesModeTabs).getByRole('tab', { name: 'All Drives' }));

    expect(within(timeline).getByText('Opening touchdown drive capped by Pacheco rush')).toBeDefined();
    expect(within(timeline).getByText('Three-and-out forced by Chiefs defense')).toBeDefined();

    // Filter drives by Q1
    fireEvent.click(within(quarterGroup).getByRole('button', { name: 'Q1' }));
    expect(within(timeline).getByText('Opening touchdown drive capped by Pacheco rush')).toBeDefined();
    expect(within(timeline).queryByText('Three-and-out forced by Chiefs defense')).toBeNull();
  });

  it('filters carousel by AFC, NFC, and Live pills and updates active game when current selection is filtered out', async () => {
    vi.useFakeTimers();

    const nfcLive = {
      id: 'g-nfc-live',
      status: 'LIVE',
      quarter: 'Q2',
      time: '04:10',
      away: 'San Francisco 49ers',
      home: 'Los Angeles Rams',
      awayAbbr: 'SF',
      homeAbbr: 'LAR',
      awayScore: 14,
      homeScore: 10,
      awayConference: 'NFC',
      homeConference: 'NFC',
    };
    const afcFinal = {
      id: 'g-afc-final',
      status: 'FINAL',
      away: 'Miami Dolphins',
      home: 'New York Jets',
      awayAbbr: 'MIA',
      homeAbbr: 'NYJ',
      awayScore: 27,
      homeScore: 20,
      awayConference: 'AFC',
      homeConference: 'AFC',
    };
    const interFinal = {
      id: 'g-inter-final',
      status: 'FINAL',
      away: 'Pittsburgh Steelers',
      home: 'Chicago Bears',
      awayAbbr: 'PIT',
      homeAbbr: 'CHI',
      awayScore: 23,
      homeScore: 13,
      awayConference: 'AFC',
      homeConference: 'NFC',
    };

    globalThis.fetch = vi.fn((url) => {
      if (url.includes('/api/nfl/games/matchcenter')) {
        return jsonResponse({ recent: [nfcLive, afcFinal, interFinal], upcoming: [] });
      }
      if (url.includes('/api/nfl/games/g-')) {
        const id = url.split('/api/nfl/games/')[1].split('?')[0];
        return jsonResponse({ id });
      }
      if (url.includes('/api/nfl/standings')) return jsonResponse({ AFC: [], NFC: [] });
      if (url.includes('/api/nfl/stats/leaders')) return jsonResponse({});
      if (url.includes('/api/nfl/teams/logos')) return jsonResponse({});
      if (url.includes('/api/nfl/team/')) return jsonResponse({});
      return jsonResponse({});
    });

    const { container } = renderNFLHome();
    await flushTimersAndEffects();

    // Initially g-nfc-live is selected
    expect(document.getElementById('match-card-g-nfc-live').getAttribute('aria-pressed')).toBe('true');

    const filterGroup = screen.getByRole('group', { name: 'Match filters' });
    const carousel = container.querySelector('.scoreboard-list');

    // Click AFC: g-nfc-live is filtered out -> active game switches to g-afc-final
    fireEvent.click(within(filterGroup).getByRole('button', { name: 'AFC' }));
    await flushTimersAndEffects();

    expect(document.getElementById('match-card-g-nfc-live')).toBeNull();
    expect(document.getElementById('match-card-g-afc-final').getAttribute('aria-pressed')).toBe('true');
    expect(within(carousel).getByText('Miami Dolphins')).toBeDefined();
    expect(within(carousel).getByText('Pittsburgh Steelers')).toBeDefined();
    expect(within(container.querySelector('.nfl-scorebug-hero')).getByRole('heading', { name: 'Miami Dolphins' })).toBeDefined();

    // Click NFC: g-afc-final is filtered out -> active game switches to g-nfc-live
    fireEvent.click(within(filterGroup).getByRole('button', { name: 'NFC' }));
    await flushTimersAndEffects();

    expect(document.getElementById('match-card-g-afc-final')).toBeNull();
    expect(document.getElementById('match-card-g-nfc-live').getAttribute('aria-pressed')).toBe('true');
    expect(within(carousel).getByText('San Francisco 49ers')).toBeDefined();
    expect(within(carousel).getByText('Pittsburgh Steelers')).toBeDefined();

    // Click Live (1): only g-nfc-live remains in carousel
    fireEvent.click(within(filterGroup).getByRole('button', { name: 'Live (1)' }));
    await flushTimersAndEffects();

    expect(document.getElementById('match-card-g-nfc-live')).not.toBeNull();
    expect(document.getElementById('match-card-g-inter-final')).toBeNull();
    expect(document.getElementById('match-card-g-afc-final')).toBeNull();
  });

  it('falls back to /api/nfl/games/today when /api/nfl/games/matchcenter fails', async () => {
    vi.useFakeTimers();
    const { liveGame, upcomingGame1 } = buildSampleGames();

    globalThis.fetch = vi.fn((url) => {
      if (url.includes('/api/nfl/games/matchcenter')) {
        return jsonResponse({ error: 'matchcenter unavailable' }, false, 500);
      }
      if (url.includes('/api/nfl/games/today')) {
        return jsonResponse([liveGame, upcomingGame1]);
      }
      if (url.includes(`/api/nfl/games/${liveGame.id}`)) {
        return jsonResponse(buildLiveGameDetail(liveGame.id));
      }
      if (url.includes('/api/nfl/standings')) return jsonResponse({ AFC: [], NFC: [] });
      if (url.includes('/api/nfl/stats/leaders')) return jsonResponse({});
      if (url.includes('/api/nfl/teams/logos')) return jsonResponse({});
      if (url.includes('/api/nfl/team/')) return jsonResponse({});
      return jsonResponse({});
    });

    const { container } = renderNFLHome();
    await flushTimersAndEffects();

    const fetchUrls = globalThis.fetch.mock.calls.map(([u]) => u);
    expect(fetchUrls.some((u) => u.includes('/api/nfl/games/matchcenter'))).toBe(true);
    expect(fetchUrls.some((u) => u.includes('/api/nfl/games/today'))).toBe(true);

    // Fallback data normalized into Recent (1) and Upcoming (1)
    expect(within(document.getElementById('nfl-block-recent')).getByText('(1)')).toBeDefined();
    expect(within(document.getElementById('nfl-block-upcoming')).getByText('(1)')).toBeDefined();

    const hero = container.querySelector('.nfl-scorebug-hero');
    expect(within(hero).getByRole('heading', { name: 'Kansas City Chiefs' })).toBeDefined();
    expect(within(hero).getByRole('heading', { name: 'Buffalo Bills' })).toBeDefined();
  });

  it('renders Team Preview tab, Top Performers, Mini Standings AFC/NFC toggle, and flashes score on live poll updates', async () => {
    vi.useFakeTimers();
    const startNow = Date.now();
    const { liveGame, upcomingGame1 } = buildSampleGames();

    globalThis.fetch = vi.fn((url) => {
      const isSecondPoll = Date.now() - startNow >= 20_000;
      if (url.includes('/api/nfl/games/matchcenter')) {
        return jsonResponse({
          recent: [
            {
              ...liveGame,
              awayScore: isSecondPoll ? 31 : 24,
              homeScore: 21,
            },
          ],
          upcoming: [upcomingGame1],
        });
      }
      if (url.includes(`/api/nfl/games/${liveGame.id}`)) {
        return jsonResponse({
          ...buildLiveGameDetail(liveGame.id),
          awayScore: isSecondPoll ? 31 : 24,
          homeScore: 21,
        });
      }
      if (url.includes('/api/nfl/team/KC/info')) {
        return jsonResponse({
          abbr: 'KC',
          name: 'Kansas City Chiefs',
          wins: 11,
          losses: 2,
          ties: 0,
          pct: '.846',
          streak: 'W3',
          pf: 360,
          pa: 245,
          conference: 'AFC',
          rank: 1,
        });
      }
      if (url.includes('/api/nfl/team/BUF/info')) {
        return jsonResponse({
          abbr: 'BUF',
          name: 'Buffalo Bills',
          wins: 10,
          losses: 3,
          ties: 0,
          pct: '.769',
          streak: 'W1',
          pf: 378,
          pa: 268,
          conference: 'AFC',
          rank: 2,
        });
      }
      if (url.includes('/api/nfl/team/')) {
        return jsonResponse({ abbr: 'BAL', wins: 9, losses: 4, pf: 392, pa: 280, conference: 'AFC', rank: 3 });
      }
      if (url.includes('/api/nfl/standings')) {
        return jsonResponse({
          AFC: [
            { abbr: 'KC', team: 'Kansas City Chiefs', rank: 1, wins: 11, losses: 2, ties: 0, pct: '.846', streak: 'W3' },
          ],
          NFC: [
            { abbr: 'DET', team: 'Detroit Lions', rank: 1, wins: 12, losses: 1, ties: 0, pct: '.923', streak: 'W10' },
          ],
        });
      }
      if (url.includes('/api/nfl/stats/leaders')) {
        return jsonResponse({
          Passing: [{ name: 'Joe Burrow', team: 'CIN', pos: 'QB', value: 3706, rank: 1 }],
        });
      }
      if (url.includes('/api/nfl/teams/logos')) return jsonResponse({});
      return jsonResponse({});
    });

    const { container } = renderNFLHome();
    await flushTimersAndEffects();

    // Sidebar shows Game Leaders & AFC standings by default
    const sidebar = container.querySelector('.match-center-right');
    expect(within(sidebar).getByText('GAME LEADERS')).toBeDefined();
    expect(within(sidebar).getByText('Patrick Mahomes')).toBeDefined();
    expect(within(sidebar).getByText('Chiefs')).toBeDefined();

    // Toggle Mini Standings to NFC
    fireEvent.click(within(sidebar).getByRole('button', { name: 'NFC' }));
    expect(within(sidebar).getByText('Lions')).toBeDefined();
    expect(within(sidebar).queryByText('Chiefs')).toBeNull();

    // Team Preview tab renders season comparison for live/recent game
    fireEvent.click(document.getElementById('nfl-tab-preview'));
    const previewSection = screen.getByRole('region', { name: 'Matchup preview and season stats' });
    expect(within(previewSection).getByText('Upcoming Matchup')).toBeDefined();
    expect(within(previewSection).getByText('Pre-Kickoff')).toBeDefined();
    expect(within(previewSection).getByText('11-2')).toBeDefined();
    expect(within(previewSection).getByText('10-3')).toBeDefined();

    // Live poll after 20s updates score from 24 to 31 and triggers score flash
    expect(container.querySelector('.nfl-scorebug-numbers-row.animate-score-flash')).toBeNull();
    await flushTimersAndEffects(20_000);
    expect(within(container.querySelector('.nfl-scorebug-numbers-row')).getByText('31')).toBeDefined();
    expect(container.querySelector('.nfl-scorebug-numbers-row.animate-score-flash')).not.toBeNull();

    // Flash clears after 800ms
    await act(async () => {
      await vi.advanceTimersByTimeAsync(850);
    });
    expect(container.querySelector('.nfl-scorebug-numbers-row.animate-score-flash')).toBeNull();

    // Switching to Upcoming switches Top Performers to Season Leaders
    fireEvent.click(document.getElementById('nfl-block-upcoming'));
    await flushTimersAndEffects();
    expect(within(sidebar).getByText('SEASON LEADERS')).toBeDefined();
    expect(within(sidebar).getByText('Joe Burrow')).toBeDefined();
  });

  it('forces refresh when cached FINAL game detail in localStorage is missing boxScore and renders players', async () => {
    vi.useFakeTimers();

    localStorage.setItem(
      'airball_cache:/api/nfl/games/g_stale',
      JSON.stringify({
        timestamp: Date.now(),
        data: {
          id: 'g_stale',
          status: 'FINAL',
          away: 'Las Vegas Raiders',
          home: 'Denver Broncos',
          awayAbbr: 'LV',
          homeAbbr: 'DEN',
          homeScore: 24,
          awayScore: 20,
        },
      })
    );

    globalThis.fetch = vi.fn((url) => {
      if (url.includes('/api/nfl/games/matchcenter')) {
        return jsonResponse({
          recent: [
            {
              id: 'g_stale',
              status: 'FINAL',
              away: 'Las Vegas Raiders',
              home: 'Denver Broncos',
              awayAbbr: 'LV',
              homeAbbr: 'DEN',
              awayScore: 20,
              homeScore: 24,
              awayConference: 'AFC',
              homeConference: 'AFC',
            },
          ],
          upcoming: [],
        });
      }
      if (url.includes('/api/nfl/games/g_stale')) {
        return jsonResponse({
          id: 'g_stale',
          status: 'FINAL',
          away: 'Las Vegas Raiders',
          home: 'Denver Broncos',
          awayAbbr: 'LV',
          homeAbbr: 'DEN',
          awayScore: 20,
          homeScore: 24,
          boxScore: {
            away: {
              passing: [
                { id: 'lv-qb', name: 'Aidan OConnell', pos: 'QB', cmpAtt: '22/34', yds: 242, td: 2, int: 1 },
              ],
              rushing: [],
              receiving: [],
              defense: [],
            },
            home: {
              passing: [
                { id: 'den-qb', name: 'Bo Nix', pos: 'QB', cmpAtt: '25/35', yds: 279, td: 2, int: 0 },
              ],
              rushing: [],
              receiving: [],
              defense: [],
            },
          },
        });
      }
      if (url.includes('/api/nfl/standings')) return jsonResponse({ AFC: [], NFC: [] });
      if (url.includes('/api/nfl/stats/leaders')) return jsonResponse({});
      if (url.includes('/api/nfl/teams/logos')) return jsonResponse({});
      if (url.includes('/api/nfl/team/')) return jsonResponse({});
      return jsonResponse({});
    });

    const { container } = renderNFLHome();
    await flushTimersAndEffects();

    const fetchUrls = globalThis.fetch.mock.calls.map(([u]) => u);
    expect(fetchUrls.some((u) => u.includes('/api/nfl/games/g_stale'))).toBe(true);

    fireEvent.click(document.getElementById('nfl-tab-boxscore'));

    const boxSections = container.querySelector('.nfl-boxscore-sections');
    expect(boxSections).not.toBeNull();
    expect(within(boxSections).getByText('Aidan OConnell')).toBeDefined();

    const teamToggle = screen.getByRole('tablist', { name: 'Select team box score' });
    fireEvent.click(within(teamToggle).getByRole('tab', { name: 'Denver Broncos' }));
    expect(within(container.querySelector('.nfl-boxscore-sections')).getByText('Bo Nix')).toBeDefined();
  });

  it('auto-falls back to home side in Player Box Score when away boxScore arrays are empty', async () => {
    vi.useFakeTimers();

    globalThis.fetch = vi.fn((url) => {
      if (url.includes('/api/nfl/games/matchcenter')) {
        return jsonResponse({
          recent: [
            {
              id: 'g_onesided',
              status: 'FINAL',
              away: 'Carolina Panthers',
              home: 'Tampa Bay Buccaneers',
              awayAbbr: 'CAR',
              homeAbbr: 'TB',
              awayScore: 10,
              homeScore: 28,
              awayConference: 'NFC',
              homeConference: 'NFC',
            },
          ],
          upcoming: [],
        });
      }
      if (url.includes('/api/nfl/games/g_onesided')) {
        return jsonResponse({
          id: 'g_onesided',
          status: 'FINAL',
          away: 'Carolina Panthers',
          home: 'Tampa Bay Buccaneers',
          awayAbbr: 'CAR',
          homeAbbr: 'TB',
          awayScore: 10,
          homeScore: 28,
          boxScore: {
            away: { passing: [], rushing: [], receiving: [], defensive: [] },
            home: {
              passing: [
                { id: 'tb-qb', name: 'Baker Mayfield', pos: 'QB', cmpAtt: '24/30', yds: 312, td: 3, int: 0 },
              ],
              rushing: [
                { id: 'tb-rb', name: 'Bucky Irving', pos: 'RB', car: 16, yds: 98, td: 1 },
              ],
              receiving: [],
              defense: [],
            },
          },
        });
      }
      if (url.includes('/api/nfl/standings')) return jsonResponse({ AFC: [], NFC: [] });
      if (url.includes('/api/nfl/stats/leaders')) return jsonResponse({});
      if (url.includes('/api/nfl/teams/logos')) return jsonResponse({});
      if (url.includes('/api/nfl/team/')) return jsonResponse({});
      return jsonResponse({});
    });

    const { container } = renderNFLHome();
    await flushTimersAndEffects();

    fireEvent.click(document.getElementById('nfl-tab-boxscore'));

    const teamToggle = screen.getByRole('tablist', { name: 'Select team box score' });
    const homeTab = within(teamToggle).getByRole('tab', { name: 'Tampa Bay Buccaneers' });
    const awayTab = within(teamToggle).getByRole('tab', { name: 'Carolina Panthers' });
    expect(homeTab.getAttribute('aria-selected')).toBe('true');
    expect(awayTab.getAttribute('aria-selected')).toBe('false');

    const boxSections = container.querySelector('.nfl-boxscore-sections');
    expect(boxSections).not.toBeNull();
    expect(within(boxSections).getByText('Baker Mayfield')).toBeDefined();
    expect(within(boxSections).getByText('Bucky Irving')).toBeDefined();

    // Explicit click on away tab respects user choice and shows empty state for away
    fireEvent.click(awayTab);
    expect(awayTab.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText('No player statistics available yet')).toBeDefined();
  });

  it('hydrates optimized ESPN combiner logos (w=96&h=96) and decoding="async" before /api/nfl/teams/logos resolves', async () => {
    vi.useFakeTimers();
    const { liveGame, finalGame } = buildSampleGames();

    let resolveLogos;
    globalThis.fetch = vi.fn((url) => {
      if (url.includes('/api/nfl/teams/logos')) {
        return new Promise((resolve) => {
          resolveLogos = () =>
            resolve({
              ok: true,
              status: 200,
              json: async () => ({}),
            });
        });
      }
      if (url.includes('/api/nfl/games/matchcenter')) {
        return jsonResponse({
          recent: [
            liveGame,
            {
              ...finalGame,
              awayLogo: 'https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/phi.png',
            },
          ],
          upcoming: [],
        });
      }
      if (url.includes(`/api/nfl/games/${liveGame.id}`)) {
        return jsonResponse(buildLiveGameDetail(liveGame.id));
      }
      if (url.includes('/api/nfl/standings')) return jsonResponse({ AFC: [], NFC: [] });
      if (url.includes('/api/nfl/stats/leaders')) return jsonResponse({});
      if (url.includes('/api/nfl/team/')) return jsonResponse({});
      return jsonResponse({});
    });

    const { container } = renderNFLHome();
    await flushTimersAndEffects();

    // /api/nfl/teams/logos is still pending, yet instant combiner logos are rendered immediately
    const cardLogos = Array.from(container.querySelectorAll('.match-card-logo'));
    expect(cardLogos.length).toBeGreaterThanOrEqual(4);

    for (const img of cardLogos) {
      expect(img.getAttribute('decoding')).toBe('async');
      expect(img.getAttribute('src')).toContain('a.espncdn.com/combiner/i');
      expect(img.getAttribute('src')).toContain('w=96&h=96');
    }

    const kcLogo = cardLogos.find((img) => img.getAttribute('alt') === 'KC');
    const phiLogo = cardLogos.find((img) => img.getAttribute('alt') === 'PHI');
    expect(kcLogo.getAttribute('src')).toBe(
      'https://a.espncdn.com/combiner/i?img=/i/teamlogos/nfl/500/scoreboard/kc.png&w=96&h=96'
    );
    expect(phiLogo.getAttribute('src')).toBe(
      'https://a.espncdn.com/combiner/i?img=/i/teamlogos/nfl/500/scoreboard/phi.png&w=96&h=96'
    );

    // Resolve pending logos fetch cleanly so no in-flight request leaks
    await act(async () => {
      resolveLogos();
    });
    await flushTimersAndEffects(0);
  });
});
