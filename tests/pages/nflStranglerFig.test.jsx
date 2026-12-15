// @vitest-environment jsdom
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import { describe, expect, it, afterEach, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { SPORTS } from '../../src/utils/sportConfig';
import Navbar from '../../src/components/Navbar';
import NFLStandings from '../../src/pages/nfl/NFLStandings';
import NFLTeamDetail from '../../src/pages/nfl/NFLTeamDetail';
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

describe('Phase 1 — NFL Navigation Pruning & Route Deprecation', () => {
  it('reduces SPORTS.nfl.navItems to Games and Standings only', () => {
    expect(SPORTS.nfl.navItems.map((n) => n.path)).toEqual(['games', 'standings']);
    expect(SPORTS.nfl.navItems.map((n) => n.label)).toEqual(['Games', 'Standings']);
  });

  it('excludes deprecated Players, Stats, and Seasons from NFL Navbar search indexing', () => {
    render(
      <MemoryRouter initialEntries={['/nfl/standings']}>
        <SportProvider>
          <TimezoneProvider>
            <Navbar />
          </TimezoneProvider>
        </SportProvider>
      </MemoryRouter>
    );

    const searchInput = screen.getByLabelText('Search NFL');
    fireEvent.focus(searchInput);

    for (const term of ['players', 'stats', 'seasons']) {
      fireEvent.change(searchInput, { target: { value: term } });
      expect(screen.queryByText(`NFL ${term[0].toUpperCase()}${term.slice(1)}`)).toBeNull();
    }

    fireEvent.change(searchInput, { target: { value: 'standings' } });
    expect(screen.getByText('NFL Standings')).toBeDefined();

    fireEvent.change(searchInput, { target: { value: 'games' } });
    expect(screen.getByText('NFL Games')).toBeDefined();

    fireEvent.change(searchInput, { target: { value: 'chiefs' } });
    expect(screen.getByText('Kansas City Chiefs')).toBeDefined();
  });

  it.each([
    '/nfl/players',
    '/nfl/stats',
    '/nfl/seasons',
  ])('redirects deprecated route %s to /nfl/standings', async (deprecatedPath) => {
    window.history.pushState({}, '', deprecatedPath);
    globalThis.fetch = vi.fn((url) => {
      if (String(url).includes('/api/nfl/standings')) {
        return Promise.resolve({ ok: true, json: async () => ({ AFC: [], NFC: [] }) });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });

    render(<App />);

    await waitFor(() => {
      expect(window.location.pathname).toBe('/nfl/standings');
    });
  });
});

describe('Phase 2B — NFL Standings List-Detail & BFF Team Hydration', () => {
  it('navigates from NFLStandings to NFLTeamDetail and displays team stats, schedule, and roster bio drawer', async () => {
    globalThis.fetch = vi.fn((url) => {
      const s = String(url);
      if (s.includes('/api/nfl/standings')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            AFC: [
              {
                rank: 1,
                team: 'Kansas City Chiefs',
                abbr: 'KC',
                wins: 13,
                losses: 3,
                ties: 0,
                pct: '.813',
                pf: 440,
                pa: 320,
                diff: 120,
                streak: 'W4',
                division: 'AFC West',
              },
            ],
            NFC: [],
          }),
        });
      }
      if (s.includes('/api/nfl/team/KC/info')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            abbr: 'KC',
            name: 'Kansas City Chiefs',
            color: '#e31837',
            conference: 'AFC',
            division: 'AFC West',
            rank: 1,
            wins: 13,
            losses: 3,
            ties: 0,
            pct: '.813',
            streak: 'W4',
            pf: 440,
            pa: 320,
            ppg: 27.5,
            oppPpg: 20.0,
            diff: 7.5,
          }),
        });
      }
      if (s.includes('/api/nfl/team/KC/schedule')) {
        return Promise.resolve({
          ok: true,
          json: async () => [
            {
              id: 'future-far',
              date: '2027-01-03',
              isoDate: '2027-01-03T18:00:00Z',
              home: 'Broncos',
              away: 'Chiefs',
              homeAbbr: 'DEN',
              awayAbbr: 'KC',
              status: 'UPCOMING',
              arena: 'Empower Field at Mile High',
            },
            {
              id: 'future-next',
              date: '2026-12-20',
              isoDate: '2026-12-20T18:00:00Z',
              home: 'Chiefs',
              away: 'Raiders',
              homeAbbr: 'KC',
              awayAbbr: 'LV',
              status: 'UPCOMING',
              arena: 'GEHA Field at Arrowhead Stadium',
            },
            {
              id: 'past-older',
              date: '2026-11-29',
              isoDate: '2026-11-29T18:00:00Z',
              home: 'Chiefs',
              away: 'Chargers',
              homeAbbr: 'KC',
              awayAbbr: 'LAC',
              homeScore: 28,
              awayScore: 17,
              status: 'FINAL',
              result: 'W',
              arena: 'GEHA Field at Arrowhead Stadium',
            },
            {
              id: 'past-recent',
              date: '2026-12-13',
              isoDate: '2026-12-13T18:00:00Z',
              home: 'Bills',
              away: 'Chiefs',
              homeAbbr: 'BUF',
              awayAbbr: 'KC',
              homeScore: 24,
              awayScore: 31,
              status: 'FINAL',
              result: 'W',
              arena: 'Highmark Stadium',
            },
          ],
        });
      }
      if (s.includes('/api/nfl/team/KC/roster')) {
        return Promise.resolve({
          ok: true,
          json: async () => [
            {
              id: '3139477',
              name: 'Patrick Mahomes',
              number: '15',
              pos: 'QB',
              height: '6\' 2"',
              weight: '225 lbs',
              age: 31,
              experience: 9,
              college: 'Texas Tech',
              status: 'Active',
            },
          ],
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });

    render(
      <MemoryRouter initialEntries={['/nfl/standings']}>
        <SportProvider>
          <TimezoneProvider>
            <LocationProbe />
            <Routes>
              <Route path="/nfl/standings" element={<NFLStandings />} />
              <Route path="/nfl/teams/:teamAbbr" element={<NFLTeamDetail />} />
            </Routes>
          </TimezoneProvider>
        </SportProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Kansas City Chiefs')).toBeDefined();
    });

    // Click team link in standings (list -> detail)
    fireEvent.click(screen.getByText('Kansas City Chiefs'));

    await waitFor(() => {
      expect(screen.getByTestId('location-path').textContent).toBe('/nfl/teams/KC');
      expect(screen.getByText('Wins')).toBeDefined();
      expect(screen.getByText('Losses')).toBeDefined();
      expect(screen.getByText('PF')).toBeDefined();
      expect(screen.getByText('PA')).toBeDefined();
      expect(screen.getByText('PPG')).toBeDefined();
      expect(screen.getByText('OPP PPG')).toBeDefined();
      expect(screen.getByText('DIFF')).toBeDefined();
      expect(screen.getByText('13')).toBeDefined();
      expect(screen.getByText('3')).toBeDefined();
      expect(screen.getByText('440')).toBeDefined();
      expect(screen.getByText('320')).toBeDefined();
      expect(screen.getByText('27.5')).toBeDefined();
      expect(screen.getByText('20.0')).toBeDefined();
      expect(screen.getByText('+7.5')).toBeDefined();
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

    // Switch to Players & Stats tab and verify roster rows + expandable bio drawer
    fireEvent.click(screen.getByRole('button', { name: /Players & Stats/i }));

    await waitFor(() => {
      expect(screen.getByText('Patrick Mahomes')).toBeDefined();
    });

    expect(screen.getByText('15')).toBeDefined();
    expect(screen.getByText('QB')).toBeDefined();
    expect(screen.getByText('6\' 2"')).toBeDefined();
    expect(screen.getByText('225 lbs')).toBeDefined();
    expect(screen.getByText('31')).toBeDefined();
    expect(screen.getByText('9 yrs')).toBeDefined();
    expect(document.getElementById('player-bio-3139477')).toBeNull();

    // Progressive disclosure: click player to reveal bio drawer
    fireEvent.click(screen.getByText('Patrick Mahomes'));
    const bioDrawer = document.getElementById('player-bio-3139477');
    expect(bioDrawer).not.toBeNull();
    expect(screen.getByText(/AGE 31/i)).toBeDefined();
    expect(screen.getByText(/EXP 9 yrs/i)).toBeDefined();
    expect(screen.getByText(/COLLEGE Texas Tech/i)).toBeDefined();
  });

  it('bypasses poisoned empty [] localStorage roster cache and fetches real roster', async () => {
    localStorage.setItem(
      'airball_cache:/api/nfl/team/KC/roster',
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
      if (s.includes('/api/nfl/team/KC/info')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            abbr: 'KC',
            name: 'Kansas City Chiefs',
            color: '#e31837',
            conference: 'AFC',
            division: 'AFC West',
            rank: 1,
            wins: 13,
            losses: 3,
            ties: 0,
            pct: '.813',
            streak: 'W4',
            pf: 440,
            pa: 320,
            ppg: 27.5,
            oppPpg: 20.0,
            diff: 7.5,
          }),
        });
      }
      if (s.includes('/api/nfl/team/KC/schedule')) {
        return Promise.resolve({ ok: true, status: 200, json: async () => [] });
      }
      if (s.includes('/api/nfl/team/KC/roster')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => [
            {
              id: '3139477',
              name: 'Patrick Mahomes',
              number: '15',
              pos: 'QB',
              height: '6\' 2"',
              weight: '225 lbs',
              age: 31,
              experience: 9,
            },
          ],
        });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
    });
    globalThis.fetch = fetchMock;

    render(
      <MemoryRouter initialEntries={['/nfl/teams/KC']}>
        <SportProvider>
          <TimezoneProvider>
            <Routes>
              <Route path="/nfl/teams/:teamAbbr" element={<NFLTeamDetail />} />
            </Routes>
          </TimezoneProvider>
        </SportProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getAllByText(/Kansas City Chiefs/i).length).toBeGreaterThan(0);
    });

    fireEvent.click(screen.getByRole('button', { name: /Players & Stats/i }));

    await waitFor(() => {
      expect(screen.getByText('Patrick Mahomes')).toBeDefined();
    });

    expect(
      fetchMock.mock.calls.some(([calledUrl]) => String(calledUrl).includes('/api/nfl/team/KC/roster'))
    ).toBe(true);
    expect(screen.getByText('QB')).toBeDefined();
    expect(screen.getByText('15')).toBeDefined();
    expect(screen.getByText('9 yrs')).toBeDefined();
  });

  it('renders team info immediately when /api/nfl/team/KC/roster returns 503 and recovers on Retry', async () => {
    let rosterAttempts = 0;

    globalThis.fetch = vi.fn((url) => {
      const s = String(url);
      if (s.includes('/api/nfl/team/KC/info')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            abbr: 'KC',
            name: 'Kansas City Chiefs',
            color: '#e31837',
            conference: 'AFC',
            division: 'AFC West',
            rank: 1,
            wins: 13,
            losses: 3,
            ties: 0,
            pct: '.813',
            streak: 'W4',
            pf: 440,
            pa: 320,
            ppg: 27.5,
            oppPpg: 20.0,
            diff: 7.5,
          }),
        });
      }
      if (s.includes('/api/nfl/team/KC/schedule')) {
        return Promise.resolve({ ok: true, status: 200, json: async () => [] });
      }
      if (s.includes('/api/nfl/team/KC/roster')) {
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
              id: '3139477',
              name: 'Patrick Mahomes',
              number: '15',
              pos: 'QB',
              height: '6\' 2"',
              weight: '225 lbs',
              age: 31,
              experience: 9,
            },
          ],
        });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
    });

    render(
      <MemoryRouter initialEntries={['/nfl/teams/KC']}>
        <SportProvider>
          <TimezoneProvider>
            <Routes>
              <Route path="/nfl/teams/:teamAbbr" element={<NFLTeamDetail />} />
            </Routes>
          </TimezoneProvider>
        </SportProvider>
      </MemoryRouter>
    );

    // Team info renders immediately even though /roster returned 503
    await waitFor(() => {
      expect(screen.getAllByText(/Kansas City Chiefs/i).length).toBeGreaterThan(0);
      expect(screen.getAllByText(/13/).length).toBeGreaterThan(0);
      expect(screen.getAllByText(/3/).length).toBeGreaterThan(0);
      expect(screen.getByText('440')).toBeDefined();
      expect(screen.getByText('320')).toBeDefined();
      expect(screen.getByText('27.5')).toBeDefined();
      expect(screen.getByText('20.0')).toBeDefined();
      expect(screen.getByText('+7.5')).toBeDefined();
    });

    // Players & Stats tab shows Retry button after 503
    fireEvent.click(screen.getByRole('button', { name: /Players & Stats/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Retry/i })).toBeDefined();
    });

    // Clicking Retry recovers and displays the roster players
    fireEvent.click(screen.getByRole('button', { name: /Retry/i }));

    await waitFor(() => {
      expect(screen.getByText('Patrick Mahomes')).toBeDefined();
    });

    expect(screen.getByText('QB')).toBeDefined();
    expect(screen.getByText('15')).toBeDefined();
    expect(screen.getByText('9 yrs')).toBeDefined();
  });
});
