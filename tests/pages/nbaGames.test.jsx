// @vitest-environment jsdom
import { render, screen, cleanup, waitFor, fireEvent, act } from '@testing-library/react';
import { describe, expect, it, afterEach, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import NBAGames from '../../src/pages/nba/NBAGames';
import { SportProvider } from '../../src/context/SportContext';
import { TimezoneProvider } from '../../src/context/TimezoneContext';
import { clearCache, getCached } from '../../src/utils/cache';
import { clampDateToRange, getVisibleDateRange } from '../../src/utils/timezone';

afterEach(() => {
  cleanup();
  clearCache();
  localStorage.clear();
  sessionStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function renderNBAGames() {
  return render(
    <MemoryRouter initialEntries={['/nba/games']}>
      <SportProvider>
        <TimezoneProvider>
          <NBAGames />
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
    homeAbbr: 'BOS',
    awayAbbr: 'LAL',
    homeScore: 105 + (idx % 20),
    awayScore: 98 + (idx % 15),
    arena: `Arena ${idx + 1}`,
    date,
  }));
}

function mockScoreboardFetch(handler) {
  const fetchMock = vi.fn((url, opts) => {
    if (String(url).includes('/api/nba/teams/logos')) {
      return Promise.resolve({ ok: true, json: async () => ({}) });
    }
    return handler(String(url), opts);
  });
  globalThis.fetch = fetchMock;
  return fetchMock;
}

describe('NBAGames bounded sliding-window calendar', () => {
  it('renders a 15-day date rail clamped to [today - 7 days, today + 7 days] in user timezone', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T12:00:00Z'));
    localStorage.setItem('app_user_timezone', 'UTC');

    const range = getVisibleDateRange(-7, 7, 'UTC');
    expect(range.today).toBe('2026-12-10');
    expect(range.minDate).toBe('2026-12-03');
    expect(range.maxDate).toBe('2026-12-17');
    expect(range.dates).toHaveLength(15);
    expect(clampDateToRange('2026-11-01', range.minDate, range.maxDate, range.today)).toBe('2026-12-03');
    expect(clampDateToRange('2026-12-31', range.minDate, range.maxDate, range.today)).toBe('2026-12-17');

    const fetchMock = mockScoreboardFetch(() =>
      Promise.resolve({ ok: true, json: async () => makeGames(2, 'LIVE', '2026-12-10') })
    );

    const { container } = renderNBAGames();

    await waitFor(() => {
      expect(screen.getAllByAltText('Home Team 1').length).toBeGreaterThan(0);
    });

    const chips = container.querySelectorAll('#nba-date-strip .nba-date-chip');
    expect(chips).toHaveLength(15);
    expect(chips[0].getAttribute('data-date')).toBe('2026-12-03');
    expect(chips[14].getAttribute('data-date')).toBe('2026-12-17');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/nba/games/today?date=2026-12-10&tz=UTC',
      expect.any(Object)
    );
  });

  it('renders centered logos and scores without crowded team names inside .game-matchup', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T12:00:00Z'));
    localStorage.setItem('app_user_timezone', 'UTC');

    mockScoreboardFetch(() =>
      Promise.resolve({
        ok: true,
        json: async () => [
          {
            id: 'g-centered',
            status: 'FINAL',
            home: 'Boston Celtics',
            away: 'Los Angeles Lakers',
            homeAbbr: 'BOS',
            awayAbbr: 'LAL',
            homeScore: 112,
            awayScore: 104,
            arena: 'TD Garden',
            date: '2026-12-10',
          },
        ],
      })
    );

    const { container } = renderNBAGames();

    await waitFor(() => {
      expect(screen.getByAltText('Los Angeles Lakers')).toBeDefined();
      expect(screen.getByAltText('Boston Celtics')).toBeDefined();
    });

    const matchup = container.querySelector('.game-matchup.nba-centered-matchup');
    expect(matchup).not.toBeNull();
    expect(matchup.querySelector('.game-team-name')).toBeNull();
    expect(matchup.textContent).toContain('104');
    expect(matchup.textContent).toContain('@');
    expect(matchup.textContent).toContain('112');
  });

  it('shows error state with Retry button on 503 without poisoning cache and recovers on Retry', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T12:00:00Z'));
    localStorage.setItem('app_user_timezone', 'UTC');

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
                home: 'Boston Celtics',
                away: 'Los Angeles Lakers',
                homeAbbr: 'BOS',
                awayAbbr: 'LAL',
                homeScore: 112,
                awayScore: 104,
                arena: 'TD Garden',
                date: '2026-12-10',
              },
            ],
          });
      });
    });

    renderNBAGames();

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeDefined();
    });

    expect(screen.getByText(/Unable to load NBA games right now/i)).toBeDefined();
    expect(getCached('nba_games_date_2026-12-10_UTC')).toBeNull();

    const retryBtn = screen.getByRole('button', { name: /Retry/i });
    expect(retryBtn.getAttribute('type')).toBe('button');

    fireEvent.click(retryBtn);

    expect(screen.getByText(/Loading NBA schedules and results/i)).toBeDefined();
    expect(screen.queryByRole('alert')).toBeNull();

    await act(async () => {
      resolveRetry();
    });

    await waitFor(() => {
      expect(screen.getByAltText('Boston Celtics')).toBeDefined();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/nba/games/today?date=2026-12-10&tz=UTC',
      expect.any(Object)
    );
    expect(getCached('nba_games_date_2026-12-10_UTC')?.data).toHaveLength(1);
  });

  it('shows error state instead of empty message on network error', async () => {
    mockScoreboardFetch(() => Promise.reject(new Error('Network error')));

    renderNBAGames();

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeDefined();
    });

    expect(screen.queryByText(/No NBA games scheduled/i)).toBeNull();
    expect(screen.getByRole('button', { name: /Retry/i })).toBeDefined();
  });

  it('switches dates along the rail, filters by status/search, and jumps back to Today', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T12:00:00Z'));
    localStorage.setItem('app_user_timezone', 'UTC');

    mockScoreboardFetch((url) => {
      if (url.includes('date=2026-12-08')) {
        return Promise.resolve({
          ok: true,
          json: async () => [
            {
              id: 'past-1',
              status: 'FINAL',
              home: 'Miami Heat',
              away: 'New York Knicks',
              homeAbbr: 'MIA',
              awayAbbr: 'NYK',
              homeScore: 109,
              awayScore: 101,
              arena: 'Kaseya Center',
              date: '2026-12-08',
            },
          ],
        });
      }
      return Promise.resolve({
        ok: true,
        json: async () => [
          ...makeGames(2, 'FINAL', '2026-12-10'),
          {
            id: 'live-1',
            status: 'LIVE',
            home: 'Denver Nuggets',
            away: 'Phoenix Suns',
            homeAbbr: 'DEN',
            awayAbbr: 'PHX',
            homeScore: 88,
            awayScore: 85,
            arena: 'Ball Arena',
            date: '2026-12-10',
          },
        ],
      });
    });

    const { container } = renderNBAGames();

    await waitFor(() => {
      expect(screen.getByAltText('Denver Nuggets')).toBeDefined();
    });

    // All 4 status filter buttons have type="button"
    const filterButtons = container.querySelectorAll('#game-status-filters button');
    expect(filterButtons.length).toBe(4);
    filterButtons.forEach((btn) => expect(btn.getAttribute('type')).toBe('button'));

    // Click past date chip (2026-12-08)
    fireEvent.click(document.getElementById('nba-date-chip-2026-12-08'));

    await waitFor(() => {
      expect(screen.getByAltText('Miami Heat')).toBeDefined();
    });
    expect(screen.queryByAltText('Denver Nuggets')).toBeNull();

    // Jump back to Today
    fireEvent.click(document.getElementById('nba-date-jump-today'));

    await waitFor(() => {
      expect(screen.getByAltText('Denver Nuggets')).toBeDefined();
    });

    // Filter by Live
    fireEvent.click(screen.getByRole('button', { name: 'Live' }));
    expect(screen.getByAltText('Denver Nuggets')).toBeDefined();
    expect(screen.queryByAltText('Home Team 1')).toBeNull();

    // Filter back to All Games and search
    fireEvent.click(screen.getByRole('button', { name: 'All Games' }));
    fireEvent.change(screen.getByPlaceholderText('Search by team name...'), {
      target: { value: 'Suns' },
    });
    expect(screen.getByAltText('Denver Nuggets')).toBeDefined();
    expect(screen.queryByAltText('Home Team 1')).toBeNull();
  });

  it('updates daily partition key dynamically across timezone midnight', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T23:59:50Z'));
    localStorage.setItem('app_user_timezone', 'UTC');

    const fetchMock = mockScoreboardFetch(() =>
      Promise.resolve({ ok: true, json: async () => makeGames(1, 'FINAL', '2026-12-10') })
    );

    renderNBAGames();

    await waitFor(() => {
      expect(screen.getByAltText('Home Team 1')).toBeDefined();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/nba/games/today?date=2026-12-10&tz=UTC',
      expect.any(Object)
    );
    expect(getCached('nba_games_date_2026-12-10_UTC')?.data).toHaveLength(1);

    cleanup();

    vi.setSystemTime(new Date('2026-12-11T00:05:00Z'));

    renderNBAGames();

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/nba/games/today?date=2026-12-11&tz=UTC',
        expect.any(Object)
      );
    });
    expect(getCached('nba_games_date_2026-12-11_UTC')?.data).toHaveLength(1);
  });
});
