// @vitest-environment jsdom
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { describe, expect, it, afterEach, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { SPORTS, getSportConfig } from '../../src/utils/sportConfig';
import FootballHome from '../../src/pages/football/FootballHome';
import FootballGames from '../../src/pages/football/FootballGames';
import FootballDomestic from '../../src/pages/football/FootballDomestic';
import FootballEurope from '../../src/pages/football/FootballEurope';
import FootballTeamDetail from '../../src/pages/football/FootballTeamDetail';
import FootballMatchStats from '../../src/components/football/FootballMatchStats';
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

function jsonResponse(payload, ok = true, status = 200) {
  return Promise.resolve({
    ok,
    status,
    json: async () => payload,
  });
}

function renderWithProviders(ui, initialEntries = ['/football']) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <SportProvider>
        <TimezoneProvider>{ui}</TimezoneProvider>
      </SportProvider>
    </MemoryRouter>
  );
}

function buildSampleHomePayload(leagueSlug = 'epl') {
  const isLaLiga = leagueSlug === 'laliga';
  const todayIso = new Date().toISOString().slice(0, 10);
  const tomorrowIso = new Date(Date.now() + 86400000).toISOString().slice(0, 10);

  return {
    league: {
      slug: leagueSlug,
      name: isLaLiga ? 'La Liga' : 'Premier League',
      shortName: isLaLiga ? 'La Liga' : 'EPL',
      abbr: isLaLiga ? 'LAL' : 'EPL',
    },
    leagues: {
      domestic: [
        { slug: 'epl', name: 'Premier League', shortName: 'EPL', abbr: 'EPL' },
        { slug: 'laliga', name: 'La Liga', shortName: 'La Liga', abbr: 'LAL' },
        { slug: 'seriea', name: 'Serie A', shortName: 'Serie A', abbr: 'SER' },
        { slug: 'bundesliga', name: 'Bundesliga', shortName: 'Bundesliga', abbr: 'BUN' },
        { slug: 'ligue1', name: 'Ligue 1', shortName: 'Ligue 1', abbr: 'L1' },
      ],
      europe: [
        { slug: 'ucl', name: 'Champions League', shortName: 'UCL', abbr: 'UCL' },
        { slug: 'uel', name: 'Europa League', shortName: 'UEL', abbr: 'UEL' },
        { slug: 'uecl', name: 'Conference League', shortName: 'UECL', abbr: 'UEC' },
      ],
    },
    current: [
      {
        id: isLaLiga ? 'g-laliga-barca-real' : 'g-epl-ars-liv',
        league: leagueSlug,
        leagueName: isLaLiga ? 'La Liga' : 'Premier League',
        matchday: 18,
        status: 'LIVE',
        minute: 34,
        date: todayIso,
        isoDate: `${todayIso}T14:00:00Z`,
        venue: isLaLiga ? 'Camp Nou' : 'Emirates Stadium',
        home: isLaLiga ? 'Barcelona' : 'Arsenal',
        homeAbbr: isLaLiga ? 'BAR' : 'ARS',
        homeSlug: isLaLiga ? 'barcelona' : 'arsenal',
        homeScore: 2,
        away: isLaLiga ? 'Real Madrid' : 'Liverpool',
        awayAbbr: isLaLiga ? 'RMA' : 'LIV',
        awaySlug: isLaLiga ? 'real-madrid' : 'liverpool',
        awayScore: 1,
      },
    ],
    upcoming: [
      {
        id: isLaLiga ? 'g-laliga-sev-val' : 'g-epl-mci-che',
        league: leagueSlug,
        leagueName: isLaLiga ? 'La Liga' : 'Premier League',
        matchday: 18,
        status: 'UPCOMING',
        date: tomorrowIso,
        isoDate: `${tomorrowIso}T16:30:00Z`,
        venue: isLaLiga ? 'Ramon Sanchez Pizjuan' : 'Etihad Stadium',
        home: isLaLiga ? 'Sevilla' : 'Manchester City',
        homeAbbr: isLaLiga ? 'SEV' : 'MCI',
        homeSlug: isLaLiga ? 'sevilla' : 'man-city',
        away: isLaLiga ? 'Valencia' : 'Chelsea',
        awayAbbr: isLaLiga ? 'VAL' : 'CHE',
        awaySlug: isLaLiga ? 'valencia' : 'chelsea',
      },
    ],
    recent: [],
    miniStandings: [
      {
        rank: 1,
        teamSlug: isLaLiga ? 'barcelona' : 'arsenal',
        team: isLaLiga ? 'Barcelona' : 'Arsenal',
        shortName: isLaLiga ? 'Barcelona' : 'Arsenal',
        abbr: isLaLiga ? 'BAR' : 'ARS',
        mp: 17,
        gd: 19,
        pts: 44,
      },
    ],
    topPerformers: [
      {
        id: isLaLiga ? 'p-barca-yamal' : 'p-arsenal-odegaard',
        name: isLaLiga ? 'Lamine Yamal' : 'Martin Odegaard',
        position: isLaLiga ? 'FWD' : 'MID',
        teamSlug: isLaLiga ? 'barcelona' : 'arsenal',
        teamName: isLaLiga ? 'Barcelona' : 'Arsenal',
        rating: 8.6,
        delta: 0.4,
        has_participated: true,
        minutes_played: 34,
        breakdown: { positive: [], negative: [] },
      },
    ],
  };
}

describe('Football sportConfig', () => {
  it('defines football with strictly Games and Standings navItems and hasStandings enabled', () => {
    expect(SPORTS.football).toBeDefined();
    const cfg = getSportConfig('football');
    expect(cfg.slug).toBe('football');
    expect(cfg.hasStandings).toBe(true);
    expect(cfg.hasTeams).toBe(true);
    const labels = cfg.navItems.map((item) => item.label);
    const paths = cfg.navItems.map((item) => item.path);
    expect(labels).toEqual(['Games', 'Standings']);
    expect(paths).toEqual(['games', 'standings']);
    expect(labels).not.toContain('Domestic');
    expect(labels).not.toContain('Europe');
  });
});

describe('FootballHome', () => {
  it('defaults to EPL, renders Current & Upcoming rows simultaneously, all 5 league buttons, CIR RatingBadge, and refetches on league switch', async () => {
    const fetchMock = vi.fn((url) => {
      const s = String(url);
      if (s.includes('/api/football/home?league=laliga')) {
        return jsonResponse(buildSampleHomePayload('laliga'));
      }
      if (s.includes('/api/football/home')) {
        return jsonResponse(buildSampleHomePayload('epl'));
      }
      if (s.includes('/api/football/games/')) {
        return jsonResponse({
          ...buildSampleHomePayload('epl').current[0],
          stats: { possession: { home: 52, away: 48 } },
          lineups: { home: { starters: [], bench: [] }, away: { starters: [], bench: [] } },
          events: [],
        });
      }
      if (s.includes('/ratings')) {
        return jsonResponse({
          match_id: 'g-epl-ars-liv',
          sport: 'football',
          players: {
            'p-arsenal-odegaard': {
              rating: 8.6,
              delta: 0.4,
              has_participated: true,
              minutes_played: 34,
              breakdown: { positive: [], negative: [] },
            },
          },
        });
      }
      return jsonResponse({});
    });
    globalThis.fetch = fetchMock;

    renderWithProviders(<FootballHome />, ['/football']);

    await waitFor(() => {
      expect(document.querySelector('.fb-pitch-wrap')).not.toBeNull();
    });

    // Defaults to EPL
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/football/home?league=epl',
      expect.anything()
    );
    expect(document.getElementById('fb-league-epl').getAttribute('aria-selected')).toBe('true');

    // Toggle buttons for Current Games and Upcoming Games
    const currentBtn = document.getElementById('fb-toggle-current-btn');
    const upcomingBtn = document.getElementById('fb-toggle-upcoming-btn');
    expect(currentBtn).not.toBeNull();
    expect(upcomingBtn).not.toBeNull();
    expect(currentBtn.getAttribute('aria-selected')).toBe('true');
    expect(document.getElementById('fb-match-card-g-epl-ars-liv')).not.toBeNull();

    // Clicking Upcoming Games button reveals upcoming fixtures
    fireEvent.click(upcomingBtn);
    expect(upcomingBtn.getAttribute('aria-selected')).toBe('true');
    expect(document.getElementById('fb-match-card-g-epl-mci-che')).not.toBeNull();

    // All 5 league buttons present
    for (const label of ['EPL', 'La Liga', 'Serie A', 'Bundesliga', 'Ligue 1']) {
      expect(screen.getByRole('tab', { name: new RegExp(label, 'i') })).toBeDefined();
    }

    // Football pitch renders 11 position nodes and shortened player name with CIR RatingBadge
    const pitchNodes = document.querySelectorAll('.fb-pitch-node');
    expect(pitchNodes.length).toBe(11);
    expect(screen.getByTitle(/Martin Odegaard/i)).toBeDefined();
    const badge = document.querySelector('.cir-badge');
    expect(badge).not.toBeNull();
    expect(badge.textContent).toContain('8.6');

    // Switching to La Liga refetches /api/football/home?league=laliga
    fireEvent.click(document.getElementById('fb-league-laliga'));
    await waitFor(() => {
      expect(screen.getByTitle(/Lamine Yamal/i)).toBeDefined();
    });
    expect(
      fetchMock.mock.calls.some(([u]) => String(u).includes('/api/football/home?league=laliga'))
    ).toBe(true);
    expect(document.getElementById('fb-league-laliga').getAttribute('aria-selected')).toBe('true');
  });

  it('keeps real ESPN games and does not fall back to mock sample games when a poll returns mock fallback data', async () => {
    const todayIso = new Date().toISOString().slice(0, 10);
    const espnPayload = {
      ...buildSampleHomePayload('epl'),
      dataSource: 'espn',
      current: [
        {
          id: 'espn-epl-1',
          dataSource: 'espn',
          league: 'epl',
          status: 'LIVE',
          minute: 40,
          date: todayIso,
          isoDate: `${todayIso}T14:00:00Z`,
          home: 'Arsenal',
          homeAbbr: 'ARS',
          homeScore: 1,
          away: 'Manchester United',
          awayAbbr: 'MUN',
          awayScore: 1,
        },
        {
          id: 'espn-epl-2',
          dataSource: 'espn',
          league: 'epl',
          status: 'LIVE',
          minute: 40,
          date: todayIso,
          isoDate: `${todayIso}T14:00:00Z`,
          home: 'Chelsea',
          homeAbbr: 'CHE',
          homeScore: 2,
          away: 'Liverpool',
          awayAbbr: 'LIV',
          awayScore: 0,
        },
      ],
    };

    const mockFallbackPayload = {
      ...buildSampleHomePayload('epl'),
      dataSource: 'mock',
      current: [
        {
          id: 'g-epl-arsenal-liverpool',
          league: 'epl',
          status: 'LIVE',
          minute: 34,
          date: todayIso,
          isoDate: `${todayIso}T14:00:00Z`,
          home: 'Sample Home',
          homeAbbr: 'SMH',
          homeScore: 2,
          away: 'Sample Away',
          awayAbbr: 'SMA',
          awayScore: 1,
        },
      ],
    };

    let homeCalls = 0;
    globalThis.fetch = vi.fn((url) => {
      const s = String(url);
      if (s.includes('/api/football/home')) {
        homeCalls += 1;
        return jsonResponse(homeCalls === 1 ? espnPayload : mockFallbackPayload);
      }
      if (s.includes('/api/football/games/')) {
        return jsonResponse({
          ...espnPayload.current[0],
          stats: { possession: { home: 55, away: 45 } },
          lineups: { home: { formation: '4-2-3-1', starters: [], bench: [] }, away: { formation: '4-2-3-1', starters: [], bench: [] } },
          events: [],
        });
      }
      return jsonResponse({ players: {} });
    });

    renderWithProviders(<FootballHome />, ['/football']);

    await waitFor(() => {
      expect(document.getElementById('fb-match-card-espn-epl-1')).not.toBeNull();
      expect(document.getElementById('fb-match-card-espn-epl-2')).not.toBeNull();
    });

    // Click into second game and switch to lineups tab
    fireEvent.click(document.getElementById('fb-match-card-espn-epl-2'));
    fireEvent.click(document.getElementById('fb-tab-lineups'));

    // Force a mock fallback response through cachedFetch directly against the same URL
    const { cachedFetch } = await import('../../src/utils/cache');
    const resolved = await cachedFetch('/api/football/home?league=epl', { force: true });
    expect(resolved.dataSource).toBe('espn');
    expect(resolved.current.map((g) => g.id)).toEqual(['espn-epl-1', 'espn-epl-2']);

    // Both games remain visible and sample game never appears
    expect(document.getElementById('fb-match-card-espn-epl-1')).not.toBeNull();
    expect(document.getElementById('fb-match-card-espn-epl-2')).not.toBeNull();
    expect(document.getElementById('fb-match-card-g-epl-arsenal-liverpool')).toBeNull();
  });
});

describe('FootballGames', () => {
  it('renders 5 league buttons, FootballDateStrip, status filters, and match cards linking to /football/games/:id', async () => {
    localStorage.setItem('app_user_timezone', 'UTC');
    const todayIso = new Date().toISOString().slice(0, 10);
    globalThis.fetch = vi.fn(() =>
      jsonResponse([
        {
          id: 'g-epl-arsenal-liverpool',
          league: 'epl',
          status: 'LIVE',
          minute: 34,
          date: todayIso,
          isoDate: `${todayIso}T14:00:00Z`,
          venue: 'Emirates Stadium',
          matchday: 18,
          home: 'Arsenal',
          homeAbbr: 'ARS',
          homeScore: 2,
          away: 'Liverpool',
          awayAbbr: 'LIV',
          awayScore: 1,
        },
        {
          id: 'g-epl-city-chelsea',
          league: 'epl',
          status: 'UPCOMING',
          date: todayIso,
          isoDate: `${todayIso}T18:30:00Z`,
          venue: 'Etihad Stadium',
          matchday: 18,
          home: 'Manchester City',
          homeAbbr: 'MCI',
          away: 'Chelsea',
          awayAbbr: 'CHE',
        },
      ])
    );

    const { container } = renderWithProviders(<FootballGames />, ['/football/games']);

    await waitFor(() => {
      expect(document.getElementById('football-game-g-epl-arsenal-liverpool')).not.toBeNull();
    });

    // 5 domestic league buttons + 3 European competition buttons
    for (const slug of ['epl', 'laliga', 'seriea', 'bundesliga', 'ligue1', 'ucl', 'uel', 'uecl']) {
      expect(document.getElementById(`football-games-league-${slug}`)).not.toBeNull();
    }

    // FootballDateStrip
    expect(document.getElementById('fb-date-strip')).not.toBeNull();

    // Status filters
    const filters = document.getElementById('football-game-status-filters');
    for (const label of ['All Games', 'Live', 'Upcoming', 'Final']) {
      expect(within(filters).getByRole('button', { name: label })).toBeDefined();
    }

    // Match card links to /football/games/:id
    const card = document.getElementById('football-game-g-epl-arsenal-liverpool');
    expect(card.getAttribute('href')).toBe('/football/games/g-epl-arsenal-liverpool');

    // Status filtering works
    fireEvent.click(within(filters).getByRole('button', { name: 'Upcoming' }));
    expect(document.getElementById('football-game-g-epl-arsenal-liverpool')).toBeNull();
    expect(document.getElementById('football-game-g-epl-city-chelsea')).not.toBeNull();
    expect(container.querySelector('#football-games-list a').getAttribute('href')).toBe(
      '/football/games/g-epl-city-chelsea'
    );
  });
});

describe('FootballDomestic', () => {
  it('renders 5 top-tier leagues, defaults to Premier League, and renders clickable team links to /football/teams/:slug', async () => {
    globalThis.fetch = vi.fn(() =>
      jsonResponse({
        league: { slug: 'epl', name: 'Premier League' },
        zones: [{ key: 'ucl', label: 'Champions League', color: '#2563EB', from: 1, to: 4 }],
        standings: [
          {
            rank: 1,
            teamSlug: 'arsenal',
            team: 'Arsenal',
            abbr: 'ARS',
            mp: 17,
            w: 14,
            d: 2,
            l: 1,
            gf: 36,
            ga: 17,
            gd: 19,
            pts: 44,
            form: ['W', 'W', 'D', 'W', 'W'],
            zone: 'ucl',
          },
        ],
      })
    );

    renderWithProviders(<FootballDomestic />, ['/football/domestic']);

    await waitFor(() => {
      expect(document.getElementById('football-domestic-table')).not.toBeNull();
    });

    for (const label of ['Premier League', 'La Liga', 'Serie A', 'Bundesliga', 'Ligue 1']) {
      expect(screen.getByRole('tab', { name: new RegExp(label, 'i') })).toBeDefined();
    }
    expect(document.getElementById('football-domestic-league-epl').getAttribute('aria-selected')).toBe('true');

    const arsenalLink = screen.getByRole('link', { name: /Arsenal/i });
    expect(arsenalLink.getAttribute('href')).toBe('/football/teams/arsenal');
  });
});

describe('FootballEurope', () => {
  it('renders 3 UEFA competitions, defaults to UCL, and renders clickable team links to /football/teams/:slug', async () => {
    globalThis.fetch = vi.fn(() =>
      jsonResponse({
        league: { slug: 'ucl', name: 'Champions League' },
        zones: [{ key: 'r16', label: 'Round of 16', color: '#2563EB', from: 1, to: 8 }],
        standings: [
          {
            rank: 1,
            teamSlug: 'real-madrid',
            team: 'Real Madrid',
            abbr: 'RMA',
            mp: 6,
            w: 5,
            d: 1,
            l: 0,
            gf: 16,
            ga: 5,
            gd: 11,
            pts: 16,
            form: ['W', 'W', 'W', 'D', 'W'],
            zone: 'r16',
          },
        ],
      })
    );

    renderWithProviders(<FootballEurope />, ['/football/europe']);

    await waitFor(() => {
      expect(document.getElementById('football-europe-table')).not.toBeNull();
    });

    for (const label of ['Champions League', 'Europa League', 'Conference League']) {
      expect(screen.getByRole('tab', { name: new RegExp(label, 'i') })).toBeDefined();
    }
    expect(document.getElementById('football-europe-comp-ucl').getAttribute('aria-selected')).toBe('true');

    const rmaLink = screen.getByRole('link', { name: /Real Madrid/i });
    expect(rmaLink.getAttribute('href')).toBe('/football/teams/real-madrid');
  });
});

describe('FootballTeamDetail', () => {
  it('renders coming soon preview notice, Squad & Ratings tab with CIR RatingBadge, and Fixtures tab', async () => {
    globalThis.fetch = vi.fn(() =>
      jsonResponse({
        team: {
          slug: 'arsenal',
          name: 'Arsenal',
          abbr: 'ARS',
          league: 'epl',
          leagueName: 'Premier League',
          country: 'ENG',
          stadium: 'Emirates Stadium',
          manager: 'Mikel Arteta',
          color: '#EF0107',
        },
        standings: { rank: 1, mp: 17, w: 14, d: 2, l: 1, gf: 36, ga: 17, gd: 19, pts: 44 },
        europeStandings: { league: 'ucl', rank: 3, pts: 13 },
        squad: [
          {
            id: 'p-arsenal-saka',
            name: 'Bukayo Saka',
            number: 7,
            position: 'FWD',
            age: 25,
            appearances: 17,
            goals: 9,
            assists: 7,
            xG: 7.4,
            rating: 8.2,
          },
        ],
        schedule: [
          {
            id: 'g-epl-arsenal-liverpool',
            status: 'LIVE',
            date: '2026-12-22',
            isoDate: '2026-12-22T14:00:00Z',
            home: 'Arsenal',
            homeSlug: 'arsenal',
            homeAbbr: 'ARS',
            homeScore: 2,
            away: 'Liverpool',
            awaySlug: 'liverpool',
            awayAbbr: 'LIV',
            awayScore: 1,
            venue: 'Emirates Stadium',
          },
        ],
      })
    );

    renderWithProviders(
      <Routes>
        <Route path="/football/teams/:teamSlug" element={<FootballTeamDetail />} />
      </Routes>,
      ['/football/teams/arsenal']
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Arsenal' })).toBeDefined();
    });

    // Coming soon preview notice
    expect(screen.getByText(/coming soon/i)).toBeDefined();

    // Squad & Ratings tab with CIR RatingBadge
    expect(document.getElementById('football-squad-table')).not.toBeNull();
    expect(screen.getByText('Bukayo Saka')).toBeDefined();
    const badge = document.querySelector('#football-squad-table .cir-badge');
    expect(badge).not.toBeNull();
    expect(badge.textContent).toContain('8.2');

    // Fixtures tab
    fireEvent.click(document.getElementById('football-tab-fixtures'));
    expect(document.getElementById('football-fixtures-panel')).not.toBeNull();
    const gameLink = document.getElementById('football-team-game-g-epl-arsenal-liverpool');
    expect(gameLink).not.toBeNull();
    expect(gameLink.getAttribute('href')).toBe('/football/games/g-epl-arsenal-liverpool');
  });
});

describe('Football form, qualification colors, xG stats, and UEFA matchdays', () => {
  it('renders W/D/L form badges and matches row qualification bar color EXACTLY to legend color (sanitizing ## hex)', async () => {
    globalThis.fetch = vi.fn(() =>
      jsonResponse({
        league: { slug: 'epl', name: 'Premier League' },
        zones: [{ key: 'ucl', label: 'Champions League', color: '##2563EB', from: 1, to: 4 }],
        standings: [
          {
            rank: 1,
            teamSlug: 'arsenal',
            team: 'Arsenal',
            abbr: 'ARS',
            mp: 17,
            w: 14,
            d: 2,
            l: 1,
            gf: 36,
            ga: 17,
            gd: 19,
            pts: 44,
            form: ['W', 'D', 'L', 'W', 'W'],
            zone: 'ucl',
            zoneColor: '#ff0000', // mismatched row color must be overridden by legend zone color
          },
        ],
      })
    );

    renderWithProviders(<FootballDomestic />, ['/football/domestic']);

    await waitFor(() => {
      expect(document.getElementById('football-domestic-table')).not.toBeNull();
    });

    // Form badges render exact W/D/L sequence
    const badges = Array.from(document.querySelectorAll('.fb-form-badge'));
    expect(badges.map((b) => b.textContent)).toEqual(['W', 'D', 'L', 'W', 'W']);
    expect(badges[0].classList.contains('is-win')).toBe(true);
    expect(badges[1].classList.contains('is-draw')).toBe(true);
    expect(badges[2].classList.contains('is-loss')).toBe(true);

    // Legend swatch color matches row bar boxShadow color EXACTLY (both sanitized #2563EB)
    const legendSwatch = document.querySelector('#football-domestic-legend .legend-color');
    const posCell = document.querySelector('#football-domestic-table tbody tr td');
    expect(legendSwatch.style.background).toBe('rgb(37, 99, 235)');
    expect(posCell.style.boxShadow).toMatch(/inset 3px 0 0 (#2563EB|rgb\(37, 99, 235\))/i);
  });

  it('renders xG in FootballMatchStats when present and omits it cleanly when missing or null', () => {
    const game = {
      status: 'FINAL',
      home: 'Arsenal',
      homeAbbr: 'ARS',
      away: 'Liverpool',
      awayAbbr: 'LIV',
    };

    const { rerender } = render(
      <FootballMatchStats
        game={game}
        stats={{
          possession: { home: 58, away: 42 },
          xG: { home: 1.84, away: 0.72 },
        }}
      />
    );

    expect(screen.getByText('Expected Goals (xG)')).toBeDefined();
    expect(screen.getByText('1.84')).toBeDefined();
    expect(screen.getByText('0.72')).toBeDefined();

    rerender(
      <FootballMatchStats
        game={game}
        stats={{
          possession: { home: 58, away: 42 },
          xG: { home: null, away: null },
        }}
      />
    );

    expect(screen.queryByText('Expected Goals (xG)')).toBeNull();
  });

  it('supports browsing past and future matchdays in FootballEurope for UCL/UEL/UECL', async () => {
    localStorage.setItem('app_user_timezone', 'UTC');
    globalThis.fetch = vi.fn((url) => {
      const s = String(url);
      if (s.includes('/api/football/standings/ucl')) {
        return jsonResponse({
          league: { slug: 'ucl', name: 'Champions League' },
          zones: [{ key: 'r16', label: 'Round of 16', color: '#408a71', from: 1, to: 8 }],
          standings: [
            {
              rank: 1,
              teamSlug: 'real-madrid',
              team: 'Real Madrid',
              abbr: 'RMA',
              mp: 6,
              w: 5,
              d: 1,
              l: 0,
              gf: 16,
              ga: 5,
              gd: 11,
              pts: 16,
              form: 'WWDWW',
              zone: 'r16',
            },
          ],
        });
      }
      if (s.includes('/api/football/matchdays/ucl')) {
        return jsonResponse({
          league: 'ucl',
          dates: ['2026-10-01', '2027-01-20'],
          pastDates: ['2026-10-01'],
          futureDates: ['2027-01-20'],
          matchdays: [
            { label: 'MD 2', dates: ['2026-10-01'], status: 'past' },
            { label: 'MD 7', dates: ['2027-01-20'], status: 'future' },
          ],
        });
      }
      if (s.includes('/api/football/games?league=ucl&date=2027-01-20')) {
        return jsonResponse([
          {
            id: 'ucl-future-1',
            status: 'UPCOMING',
            date: '2027-01-20',
            isoDate: '2027-01-20T20:00:00Z',
            home: 'Arsenal',
            homeAbbr: 'ARS',
            away: 'Inter',
            awayAbbr: 'INT',
            round: 'Matchday 7',
          },
        ]);
      }
      if (s.includes('/api/football/games?league=ucl&date=2026-10-01')) {
        return jsonResponse([
          {
            id: 'ucl-past-1',
            status: 'FINAL',
            date: '2026-10-01',
            isoDate: '2026-10-01T20:00:00Z',
            home: 'Barcelona',
            homeAbbr: 'BAR',
            homeScore: 3,
            away: 'Bayern Munich',
            awayAbbr: 'BAY',
            awayScore: 1,
            round: 'Matchday 2',
          },
        ]);
      }
      return jsonResponse({});
    });

    renderWithProviders(<FootballEurope />, ['/football/europe']);

    await waitFor(() => {
      expect(document.getElementById('football-europe-table')).not.toBeNull();
    });

    // Switch to Matchdays tab
    fireEvent.click(document.getElementById('football-europe-view-matchdays'));

    await waitFor(() => {
      expect(document.getElementById('football-europe-game-ucl-future-1')).not.toBeNull();
    });
    expect(document.getElementById('fb-date-chip-2026-10-01')).not.toBeNull();
    expect(document.getElementById('fb-date-chip-2027-01-20')).not.toBeNull();

    // Navigate to past matchday using Prev button
    fireEvent.click(document.getElementById('football-europe-prev-md'));
    await waitFor(() => {
      expect(document.getElementById('football-europe-game-ucl-past-1')).not.toBeNull();
    });
  });
});
