// @vitest-environment jsdom
import { render, screen, cleanup, waitFor, fireEvent, act } from '@testing-library/react';
import { describe, expect, it, afterEach, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import NFLGames from '../../src/pages/nfl/NFLGames';
import { SportProvider } from '../../src/context/SportContext';
import { TimezoneProvider } from '../../src/context/TimezoneContext';
import { clearCache, getCached } from '../../src/utils/cache';

afterEach(() => {
  cleanup();
  clearCache();
  localStorage.clear();
  sessionStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function renderNFLGames() {
  return render(
    <MemoryRouter initialEntries={['/nfl/games']}>
      <SportProvider>
        <TimezoneProvider>
          <NFLGames />
        </TimezoneProvider>
      </SportProvider>
    </MemoryRouter>
  );
}

function makeGames(count, status = 'FINAL', date = '2026-12-10') {
  return Array.from({ length: count }, (_, idx) => ({
    id: `${status.toLowerCase()}-${idx + 1}`,
    status,
    home: `Home Team ${idx + 1}`,
    away: `Away Team ${idx + 1}`,
    homeAbbr: 'KC',
    awayAbbr: 'BUF',
    homeScore: 27 + (idx % 14),
    awayScore: 20 + (idx % 10),
    arena: `Stadium ${idx + 1}`,
    date,
  }));
}

function mockScoreboardFetch(handler, scheduleGames = null) {
  const fetchMock = vi.fn((url, opts) => {
    const s = String(url);
    if (s.includes('/api/nfl/teams/logos')) {
      return Promise.resolve({ ok: true, json: async () => ({}) });
    }
    if (s === '/api/nfl/games') {
      if (scheduleGames) {
        return Promise.resolve({ ok: true, json: async () => scheduleGames });
      }
      return handler(s, opts);
    }
    return handler(s, opts);
  });
  globalThis.fetch = fetchMock;
  return fetchMock;
}

describe('NFLGames game-day-only calendar & cards', () => {
  it('only shows dates that have games (skipping zero-game days) and auto-selects the next game day', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-17T12:00:00Z'));
    localStorage.setItem('app_user_timezone', 'UTC');

    const scheduleWindow = [
      { id: 'g-16', status: 'FINAL', home: 'Chargers', away: 'Raiders', homeAbbr: 'LAC', awayAbbr: 'LV', homeScore: 24, awayScore: 17, date: '2026-12-16', isoDate: '2026-12-16T01:15:00Z' },
      { id: 'g-22', status: 'UPCOMING', home: 'Chiefs', away: 'Bills', homeAbbr: 'KC', awayAbbr: 'BUF', homeScore: 0, awayScore: 0, date: '2026-12-22', isoDate: '2026-12-22T01:15:00Z' },
    ];

    const fetchMock = mockScoreboardFetch((url) => {
      if (url.includes('date=2026-12-22')) {
        return Promise.resolve({ ok: true, json: async () => [scheduleWindow[1]] });
      }
      return Promise.resolve({ ok: true, json: async () => [scheduleWindow[0]] });
    }, scheduleWindow);

    const { container } = renderNFLGames();

    await waitFor(() => {
      expect(screen.getByAltText('Chiefs')).toBeDefined();
    });

    // Only 2026-12-16 and 2026-12-22 appear; 17, 18, 19, 20, 21 are omitted
    const chips = container.querySelectorAll('#nfl-date-strip .nfl-date-chip');
    expect(chips).toHaveLength(2);
    expect(Array.from(chips).map((c) => c.getAttribute('data-date'))).toEqual([
      '2026-12-16',
      '2026-12-22',
    ]);
    expect(document.getElementById('nfl-date-chip-2026-12-17')).toBeNull();
    expect(document.getElementById('nfl-date-chip-2026-12-20')).toBeNull();

    // Auto-selected next upcoming game day (2026-12-22) since today (2026-12-17) has no games
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/nfl/games/today?date=2026-12-22&tz=UTC',
      expect.any(Object)
    );
    expect(screen.getByText('Next Game Day')).toBeDefined();
  });

  it('renders both team logos and team names alongside scores inside .game-matchup', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T12:00:00Z'));
    localStorage.setItem('app_user_timezone', 'UTC');

    const games = [
      {
        id: 'g-full',
        status: 'FINAL',
        home: 'Kansas City Chiefs',
        away: 'Buffalo Bills',
        homeAbbr: 'KC',
        awayAbbr: 'BUF',
        homeScore: 31,
        awayScore: 24,
        arena: 'GEHA Field at Arrowhead Stadium',
        date: '2026-12-10',
        isoDate: '2026-12-10T20:00:00Z',
      },
    ];

    const { container } = (() => {
      mockScoreboardFetch(() => Promise.resolve({ ok: true, json: async () => games }), games);
      return renderNFLGames();
    })();

    await waitFor(() => {
      expect(screen.getByAltText('Buffalo Bills')).toBeDefined();
      expect(screen.getByAltText('Kansas City Chiefs')).toBeDefined();
    });

    const matchup = container.querySelector('.game-matchup');
    expect(matchup).not.toBeNull();
    const teamNames = Array.from(matchup.querySelectorAll('.game-team-name')).map((el) => el.textContent);
    expect(teamNames).toEqual(['Buffalo Bills', 'Kansas City Chiefs']);
    expect(matchup.textContent).toContain('24');
    expect(matchup.textContent).toContain('@');
    expect(matchup.textContent).toContain('31');
  });

  it('shows error state with Retry button on 503 without poisoning cache and recovers on Retry', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T12:00:00Z'));
    localStorage.setItem('app_user_timezone', 'UTC');

    const scheduleWindow = makeGames(1, 'FINAL', '2026-12-10');
    let resolveRetry;
    let gamesCalls = 0;
    const fetchMock = mockScoreboardFetch(() => {
      gamesCalls += 1;
      if (gamesCalls === 1) {
        return Promise.resolve({
          ok: false,
          status: 503,
          json: async () => ({ error: 'Upstream unavailable' }),
        });
      }
      return new Promise((resolve) => {
        resolveRetry = () =>
          resolve({
            ok: true,
            json: async () => [
              {
                id: 'g-recovered',
                status: 'FINAL',
                home: 'Kansas City Chiefs',
                away: 'Buffalo Bills',
                homeAbbr: 'KC',
                awayAbbr: 'BUF',
                homeScore: 31,
                awayScore: 24,
                arena: 'GEHA Field at Arrowhead Stadium',
                date: '2026-12-10',
              },
            ],
          });
      });
    }, scheduleWindow);

    renderNFLGames();

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeDefined();
    });

    expect(screen.getByText(/Unable to load NFL games right now/i)).toBeDefined();
    expect(getCached('nfl_games_date_2026-12-10_UTC')).toBeNull();

    const retryBtn = screen.getByRole('button', { name: /Retry/i });
    expect(retryBtn.getAttribute('type')).toBe('button');

    fireEvent.click(retryBtn);

    expect(screen.getByText(/Loading NFL schedules and results/i)).toBeDefined();
    expect(screen.queryByRole('alert')).toBeNull();

    await act(async () => {
      resolveRetry();
    });

    await waitFor(() => {
      expect(screen.getByAltText('Kansas City Chiefs')).toBeDefined();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/nfl/games/today?date=2026-12-10&tz=UTC',
      expect.any(Object)
    );
    expect(getCached('nfl_games_date_2026-12-10_UTC')?.data).toHaveLength(1);
  });

  it('shows error state instead of empty message on network error', async () => {
    mockScoreboardFetch(() => Promise.reject(new Error('Network error')));

    renderNFLGames();

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeDefined();
    });

    expect(screen.queryByText(/No NFL games scheduled/i)).toBeNull();
    expect(screen.getByRole('button', { name: /Retry/i })).toBeDefined();
  });

  it('switches game dates along the rail, filters by status/search, and jumps back to Today', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T12:00:00Z'));
    localStorage.setItem('app_user_timezone', 'UTC');

    const pastGame = {
      id: 'past-1',
      status: 'FINAL',
      home: 'Miami Dolphins',
      away: 'New York Jets',
      homeAbbr: 'MIA',
      awayAbbr: 'NYJ',
      homeScore: 27,
      awayScore: 17,
      arena: 'Hard Rock Stadium',
      date: '2026-12-08',
      isoDate: '2026-12-08T01:15:00Z',
    };
    const todayGames = [
      ...makeGames(2, 'FINAL', '2026-12-10'),
      {
        id: 'live-1',
        status: 'LIVE',
        home: 'Denver Broncos',
        away: 'Las Vegas Raiders',
        homeAbbr: 'DEN',
        awayAbbr: 'LV',
        homeScore: 21,
        awayScore: 14,
        arena: 'Empower Field at Mile High',
        date: '2026-12-10',
        isoDate: '2026-12-10T20:00:00Z',
      },
    ];

    mockScoreboardFetch((url) => {
      if (url.includes('date=2026-12-08')) {
        return Promise.resolve({ ok: true, json: async () => [pastGame] });
      }
      return Promise.resolve({ ok: true, json: async () => todayGames });
    }, [pastGame, ...todayGames]);

    const { container } = renderNFLGames();

    await waitFor(() => {
      expect(screen.getByAltText('Denver Broncos')).toBeDefined();
    });

    // All 4 status filter buttons have type="button"
    const filterButtons = container.querySelectorAll('#nfl-game-status-filters button');
    expect(filterButtons.length).toBe(4);
    filterButtons.forEach((btn) => expect(btn.getAttribute('type')).toBe('button'));

    // Click past date chip (2026-12-08)
    fireEvent.click(document.getElementById('nfl-date-chip-2026-12-08'));

    await waitFor(() => {
      expect(screen.getByAltText('Miami Dolphins')).toBeDefined();
    });
    expect(screen.queryByAltText('Denver Broncos')).toBeNull();

    // Jump back to Today
    fireEvent.click(document.getElementById('nfl-date-jump-today'));

    await waitFor(() => {
      expect(screen.getByAltText('Denver Broncos')).toBeDefined();
    });

    // Filter by Live
    fireEvent.click(screen.getByRole('button', { name: 'Live' }));
    expect(screen.getByAltText('Denver Broncos')).toBeDefined();
    expect(screen.queryByAltText('Home Team 1')).toBeNull();

    // Filter back to All Games and search
    fireEvent.click(screen.getByRole('button', { name: 'All Games' }));
    fireEvent.change(screen.getByPlaceholderText('Search by team name...'), {
      target: { value: 'Raiders' },
    });
    expect(screen.getByAltText('Denver Broncos')).toBeDefined();
    expect(screen.queryByAltText('Home Team 1')).toBeNull();
  });

  it('updates daily partition key dynamically across timezone midnight', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T23:59:50Z'));
    localStorage.setItem('app_user_timezone', 'UTC');

    const dec10 = makeGames(1, 'FINAL', '2026-12-10');
    const dec11 = makeGames(1, 'FINAL', '2026-12-11');

    const fetchMock = mockScoreboardFetch((url) => {
      if (url.includes('date=2026-12-11')) {
        return Promise.resolve({ ok: true, json: async () => dec11 });
      }
      return Promise.resolve({ ok: true, json: async () => dec10 });
    }, [...dec10, ...dec11]);

    renderNFLGames();

    await waitFor(() => {
      expect(screen.getByAltText('Home Team 1')).toBeDefined();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/nfl/games/today?date=2026-12-10&tz=UTC',
      expect.any(Object)
    );
    expect(getCached('nfl_games_date_2026-12-10_UTC')?.data).toHaveLength(1);

    cleanup();

    vi.setSystemTime(new Date('2026-12-11T00:05:00Z'));

    renderNFLGames();

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/nfl/games/today?date=2026-12-11&tz=UTC',
        expect.any(Object)
      );
    });
    expect(getCached('nfl_games_date_2026-12-11_UTC')?.data).toHaveLength(1);
  });

  it('ignores stale October or empty localStorage cache entries and renders fresh December games', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T12:00:00Z'));
    localStorage.setItem('app_user_timezone', 'UTC');

    // Poison localStorage with stale October schedule data and an empty /today entry
    localStorage.setItem(
      'airball_cache:/api/nfl/games',
      JSON.stringify({
        timestamp: Date.now(),
        data: [
          {
            id: 'oct-stale-1',
            status: 'FINAL',
            home: 'Old October Home',
            away: 'Old October Away',
            homeAbbr: 'CHI',
            awayAbbr: 'GB',
            homeScore: 10,
            awayScore: 7,
            date: '2026-10-15',
            isoDate: '2026-10-15T20:00:00Z',
          },
        ],
      })
    );
    localStorage.setItem(
      'airball_cache:/api/nfl/games/today?date=2026-12-10&tz=UTC',
      JSON.stringify({ timestamp: Date.now(), data: [] })
    );

    const decGames = [
      {
        id: 'dec-10-1',
        status: 'FINAL',
        home: 'Detroit Lions',
        away: 'Minnesota Vikings',
        homeAbbr: 'DET',
        awayAbbr: 'MIN',
        homeScore: 28,
        awayScore: 21,
        arena: 'Ford Field',
        date: '2026-12-10',
        isoDate: '2026-12-10T20:00:00Z',
      },
    ];

    mockScoreboardFetch(() => Promise.resolve({ ok: true, json: async () => decGames }), decGames);

    const { container } = renderNFLGames();

    await waitFor(() => {
      expect(screen.getByAltText('Detroit Lions')).toBeDefined();
      expect(screen.getByAltText('Minnesota Vikings')).toBeDefined();
    });

    expect(screen.queryByText('Old October Home')).toBeNull();
    const chips = container.querySelectorAll('#nfl-date-strip .nfl-date-chip');
    expect(Array.from(chips).map((c) => c.getAttribute('data-date'))).toEqual(['2026-12-10']);
    expect(document.getElementById('nfl-date-chip-2026-10-15')).toBeNull();
  });

  it('falls back to matching scheduleGames when /today returns 200 OK with empty []', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T12:00:00Z'));
    localStorage.setItem('app_user_timezone', 'UTC');

    const scheduleWindow = [
      {
        id: 'sched-dec-10',
        status: 'FINAL',
        home: 'San Francisco 49ers',
        away: 'Seattle Seahawks',
        homeAbbr: 'SF',
        awayAbbr: 'SEA',
        homeScore: 24,
        awayScore: 20,
        arena: "Levi's Stadium",
        date: '2026-12-10',
        isoDate: '2026-12-10T20:00:00Z',
      },
    ];

    mockScoreboardFetch(() => Promise.resolve({ ok: true, json: async () => [] }), scheduleWindow);

    const { container } = renderNFLGames();

    await waitFor(() => {
      expect(screen.getByAltText('San Francisco 49ers')).toBeDefined();
      expect(screen.getByAltText('Seattle Seahawks')).toBeDefined();
    });

    const matchup = container.querySelector('.game-matchup');
    expect(matchup.textContent).toContain('Seattle Seahawks');
    expect(matchup.textContent).toContain('San Francisco 49ers');
    expect(matchup.textContent).toContain('20');
    expect(matchup.textContent).toContain('24');
    expect(getCached('nfl_games_date_2026-12-10_UTC')?.data).toHaveLength(1);
  });
});
