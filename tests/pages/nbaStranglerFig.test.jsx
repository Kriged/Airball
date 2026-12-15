// @vitest-environment jsdom
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import { describe, expect, it, afterEach, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { SPORTS } from '../../src/utils/sportConfig';
import Navbar from '../../src/components/Navbar';
import NBAStandings from '../../src/pages/nba/NBAStandings';
import NBATeamDetail from '../../src/pages/nba/NBATeamDetail';
import App from '../../src/App';
import { SportProvider } from '../../src/context/SportContext';
import { TimezoneProvider } from '../../src/context/TimezoneContext';
import { clearCache } from '../../src/utils/cache';

afterEach(() => {
  cleanup();
  clearCache();
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="location-path">{loc.pathname}</div>;
}

describe('Phase 1 — NBA Navigation Pruning & Route Deprecation', () => {
  it('reduces SPORTS.nba.navItems to Games and Standings only', () => {
    expect(SPORTS.nba.navItems.map((n) => n.path)).toEqual(['games', 'standings']);
    expect(SPORTS.nba.navItems.map((n) => n.label)).toEqual(['Games', 'Standings']);
  });

  it('excludes deprecated Players, Stats, and Seasons from NBA Navbar search indexing', () => {
    render(
      <MemoryRouter initialEntries={['/nba/standings']}>
        <SportProvider>
          <TimezoneProvider>
            <Navbar />
          </TimezoneProvider>
        </SportProvider>
      </MemoryRouter>
    );

    const searchInput = screen.getByLabelText('Search NBA');
    fireEvent.focus(searchInput);

    for (const term of ['players', 'stats', 'seasons']) {
      fireEvent.change(searchInput, { target: { value: term } });
      expect(screen.queryByText(`NBA ${term[0].toUpperCase()}${term.slice(1)}`)).toBeNull();
    }

    fireEvent.change(searchInput, { target: { value: 'standings' } });
    expect(screen.getByText('NBA Standings')).toBeDefined();

    fireEvent.change(searchInput, { target: { value: 'celtics' } });
    expect(screen.getByText('Boston Celtics')).toBeDefined();
  });

  it.each([
    '/nba/players',
    '/nba/stats',
    '/nba/seasons',
    '/players',
    '/stats',
    '/seasons',
  ])('redirects deprecated route %s to /nba/standings', async (deprecatedPath) => {
    window.history.pushState({}, '', deprecatedPath);
    globalThis.fetch = vi.fn((url) => {
      if (String(url).includes('/api/standings')) {
        return Promise.resolve({ ok: true, json: async () => ({ Eastern: [], Western: [] }) });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });

    render(<App />);

    await waitFor(() => {
      expect(window.location.pathname).toBe('/nba/standings');
    });
  });
});

describe('Phase 2B — Standings List-Detail & BFF Team Hydration', () => {
  it('navigates from NBAStandings to NBATeamDetail and displays team & roster season averages', async () => {
    globalThis.fetch = vi.fn((url) => {
      const s = String(url);
      if (s.includes('/api/standings')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            Eastern: [
              {
                rank: 1,
                team: 'Boston Celtics',
                abbr: 'BOS',
                wins: 52,
                losses: 14,
                pct: '.788',
                gb: '-',
                streak: 'W5',
                last10: '9-1',
              },
            ],
            Western: [],
          }),
        });
      }
      if (s.includes('/api/nba/team/BOS/info')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            abbr: 'BOS',
            name: 'Boston Celtics',
            color: '#007a33',
            conference: 'Eastern',
            rank: 1,
            wins: 52,
            losses: 14,
            pct: '.788',
            gb: '-',
            streak: 'W5',
            last10: '9-1',
            ppg: 120.4,
            oppPpg: 109.2,
            diff: 11.2,
          }),
        });
      }
      if (s.includes('/api/nba/team/BOS/schedule')) {
        return Promise.resolve({
          ok: true,
          json: async () => [
            {
              id: 'future-far',
              date: '2027-02-20',
              isoDate: '2027-02-20T00:00:00Z',
              home: 'Celtics',
              away: 'Heat',
              homeAbbr: 'BOS',
              awayAbbr: 'MIA',
              status: 'UPCOMING',
              arena: 'TD Garden',
            },
            {
              id: 'future-next',
              date: '2026-12-18',
              isoDate: '2026-12-18T00:00:00Z',
              home: 'Celtics',
              away: 'Bulls',
              homeAbbr: 'BOS',
              awayAbbr: 'CHI',
              status: 'UPCOMING',
              arena: 'TD Garden',
            },
            {
              id: 'past-older',
              date: '2026-12-01',
              isoDate: '2026-12-01T00:00:00Z',
              home: 'Celtics',
              away: 'Nets',
              homeAbbr: 'BOS',
              awayAbbr: 'BKN',
              homeScore: 118,
              awayScore: 102,
              status: 'FINAL',
              result: 'W',
              arena: 'TD Garden',
            },
            {
              id: 'past-recent',
              date: '2026-12-12',
              isoDate: '2026-12-12T00:00:00Z',
              home: 'Knicks',
              away: 'Celtics',
              homeAbbr: 'NYK',
              awayAbbr: 'BOS',
              homeScore: 104,
              awayScore: 115,
              status: 'FINAL',
              result: 'W',
              arena: 'Madison Square Garden',
            },
          ],
        });
      }
      if (s.includes('/api/nba/team/BOS/roster')) {
        return Promise.resolve({
          ok: true,
          json: async () => [
            {
              id: '4065648',
              name: 'Jayson Tatum',
              number: '0',
              pos: 'SF',
              height: '6\' 8"',
              weight: '210 lbs',
              age: 28,
              experience: 8,
              ppg: 27.1,
              rpg: 8.5,
              apg: 5.4,
              fgPct: 47.8,
              fg3Pct: 37.9,
              ftPct: 84.5,
            },
          ],
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });

    render(
      <MemoryRouter initialEntries={['/nba/standings']}>
        <SportProvider>
          <TimezoneProvider>
            <LocationProbe />
            <Routes>
              <Route path="/nba/standings" element={<NBAStandings />} />
              <Route path="/nba/teams/:teamAbbr" element={<NBATeamDetail />} />
            </Routes>
          </TimezoneProvider>
        </SportProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Boston Celtics')).toBeDefined();
    });

    // Click team link in standings (list -> detail)
    fireEvent.click(screen.getByText('Boston Celtics'));

    await waitFor(() => {
      expect(screen.getByTestId('location-path').textContent).toBe('/nba/teams/BOS');
      expect(screen.getByText('120.4')).toBeDefined();
      expect(screen.getByText('109.2')).toBeDefined();
      expect(screen.getByText('+11.2')).toBeDefined();
    });

    // Verify Schedule All tab shows at most the single next upcoming game + newest-to-oldest completed games
    const scheduleRows = document.querySelectorAll('.td-games-list .td-game-row');
    expect(Array.from(scheduleRows).map((r) => r.id)).toEqual([
      'team-game-future-next',
      'team-game-past-recent',
      'team-game-past-older',
    ]);
    expect(document.getElementById('team-game-future-far')).toBeNull();

    // Upcoming tab shows all upcoming games sorted soonest-to-furthest
    fireEvent.click(screen.getByRole('button', { name: /Upcoming \(2\)/i }));
    const upcomingRows = document.querySelectorAll('.td-games-list .td-game-row');
    expect(Array.from(upcomingRows).map((r) => r.id)).toEqual([
      'team-game-future-next',
      'team-game-future-far',
    ]);

    // Switch to Players & Stats tab and verify hydrated season averages + shooting splits
    fireEvent.click(screen.getByRole('button', { name: /Players & Stats/i }));

    await waitFor(() => {
      expect(screen.getByText('Jayson Tatum')).toBeDefined();
    });

    expect(screen.getByText('27.1')).toBeDefined();
    expect(screen.getByText('8.5')).toBeDefined();
    expect(screen.getByText('5.4')).toBeDefined();
    expect(screen.getByText('47.8%')).toBeDefined();
    expect(screen.getByText('37.9%')).toBeDefined();
    expect(screen.getByText('84.5%')).toBeDefined();

    // Progressive disclosure: click player to reveal bio attributes
    fireEvent.click(screen.getByText('Jayson Tatum'));
    expect(screen.getByText(/AGE 28/i)).toBeDefined();
    expect(screen.getByText(/EXP 8 yrs/i)).toBeDefined();
  });

  it('bypasses poisoned empty [] localStorage roster cache and fetches real roster stats', async () => {
    localStorage.setItem(
      'airball_cache:/api/nba/team/NYK/roster',
      JSON.stringify({
        data: [],
        value: [],
        ts: Date.now(),
        timestamp: Date.now(),
        expiresAt: Date.now() + 600_000,
        expiry: Date.now() + 600_000,
      })
    );

    const fetchMock = vi.fn((url) => {
      const s = String(url);
      if (s.includes('/api/nba/team/NYK/info')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            abbr: 'NYK',
            name: 'New York Knicks',
            color: '#f58426',
            conference: 'Eastern',
            rank: 3,
            wins: 42,
            losses: 24,
            pct: '.636',
            gb: '9.5',
            streak: 'W2',
            last10: '7-3',
            ppg: 117.8,
            oppPpg: 111.4,
            diff: 6.4,
          }),
        });
      }
      if (s.includes('/api/nba/team/NYK/schedule')) {
        return Promise.resolve({ ok: true, status: 200, json: async () => [] });
      }
      if (s.includes('/api/nba/team/NYK/roster')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => [
            {
              id: '3934672',
              name: 'Jalen Brunson',
              number: '11',
              pos: 'PG',
              height: '6\' 2"',
              weight: '190 lbs',
              age: 29,
              experience: 7,
              ppg: 26.4,
              rpg: 3.1,
              apg: 7.5,
              fgPct: 48.9,
              fg3Pct: 39.1,
              ftPct: 83.2,
            },
          ],
        });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
    });
    globalThis.fetch = fetchMock;

    render(
      <MemoryRouter initialEntries={['/nba/teams/NYK']}>
        <SportProvider>
          <TimezoneProvider>
            <Routes>
              <Route path="/nba/teams/:teamAbbr" element={<NBATeamDetail />} />
            </Routes>
          </TimezoneProvider>
        </SportProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getAllByText(/New York Knicks/i).length).toBeGreaterThan(0);
    });

    fireEvent.click(screen.getByRole('button', { name: /Players & Stats/i }));

    await waitFor(() => {
      expect(screen.getByText('Jalen Brunson')).toBeDefined();
    });

    expect(
      fetchMock.mock.calls.some(([calledUrl]) => String(calledUrl).includes('/api/nba/team/NYK/roster'))
    ).toBe(true);
    expect(screen.getByText('26.4')).toBeDefined();
    expect(screen.getByText('3.1')).toBeDefined();
    expect(screen.getByText('7.5')).toBeDefined();
    expect(screen.getByText('48.9%')).toBeDefined();
    expect(screen.getByText('39.1%')).toBeDefined();
    expect(screen.getByText('83.2%')).toBeDefined();
  });

  it('renders team info immediately when roster returns 503 and recovers on Retry', async () => {
    let rosterAttempts = 0;

    globalThis.fetch = vi.fn((url) => {
      const s = String(url);
      if (s.includes('/api/nba/team/NYK/info')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            abbr: 'NYK',
            name: 'New York Knicks',
            color: '#f58426',
            conference: 'Eastern',
            rank: 3,
            wins: 42,
            losses: 24,
            pct: '.636',
            gb: '9.5',
            streak: 'W2',
            last10: '7-3',
            ppg: 117.8,
            oppPpg: 111.4,
            diff: 6.4,
          }),
        });
      }
      if (s.includes('/api/nba/team/NYK/schedule')) {
        return Promise.resolve({ ok: true, status: 200, json: async () => [] });
      }
      if (s.includes('/api/nba/team/NYK/roster')) {
        rosterAttempts += 1;
        if (rosterAttempts === 1) {
          return Promise.resolve({
            ok: false,
            status: 503,
            json: async () => ({ error: 'Service Unavailable' }),
            text: async () => 'Service Unavailable',
          });
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => [
            {
              id: '3934672',
              name: 'Jalen Brunson',
              number: '11',
              pos: 'PG',
              height: '6\' 2"',
              weight: '190 lbs',
              age: 29,
              experience: 7,
              ppg: 26.4,
              rpg: 3.1,
              apg: 7.5,
              fgPct: 48.9,
              fg3Pct: 39.1,
              ftPct: 83.2,
            },
          ],
        });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
    });

    render(
      <MemoryRouter initialEntries={['/nba/teams/NYK']}>
        <SportProvider>
          <TimezoneProvider>
            <Routes>
              <Route path="/nba/teams/:teamAbbr" element={<NBATeamDetail />} />
            </Routes>
          </TimezoneProvider>
        </SportProvider>
      </MemoryRouter>
    );

    // Team info renders immediately even though /roster returned 503
    await waitFor(() => {
      expect(screen.getAllByText(/New York Knicks/i).length).toBeGreaterThan(0);
      expect(screen.getAllByText(/42/).length).toBeGreaterThan(0);
      expect(screen.getAllByText(/24/).length).toBeGreaterThan(0);
      expect(screen.getByText('117.8')).toBeDefined();
      expect(screen.getByText('111.4')).toBeDefined();
      expect(screen.getByText('+6.4')).toBeDefined();
    });

    // Players & Stats tab shows Retry button after 503
    fireEvent.click(screen.getByRole('button', { name: /Players & Stats/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Retry/i })).toBeDefined();
    });

    // Clicking Retry recovers and displays the roster players
    fireEvent.click(screen.getByRole('button', { name: /Retry/i }));

    await waitFor(() => {
      expect(screen.getByText('Jalen Brunson')).toBeDefined();
    });

    expect(screen.getByText('26.4')).toBeDefined();
    expect(screen.getByText('3.1')).toBeDefined();
    expect(screen.getByText('7.5')).toBeDefined();
  });
});
