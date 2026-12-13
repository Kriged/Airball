// @vitest-environment jsdom
import { render, screen, cleanup, waitFor, fireEvent, act } from '@testing-library/react';
import { describe, expect, it, afterEach, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import NBAGames from '../../src/pages/nba/NBAGames';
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

function makeGames(count, status = 'FINAL') {
  return Array.from({ length: count }, (_, idx) => ({
    id: `${status.toLowerCase()}-${idx + 1}`,
    status,
    home: `Home Team ${idx + 1}`,
    away: `Away Team ${idx + 1}`,
    homeScore: 105 + (idx % 20),
    awayScore: 98 + (idx % 15),
    arena: `Arena ${idx + 1}`,
    date: '2026-12-10',
  }));
}

describe('NBAGames', () => {
  it('shows error state with Retry button on 503 without poisoning memoryCache and recovers on Retry', async () => {
    let resolveRetry;
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        json: async () => ({ error: 'Upstream unavailable' }),
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveRetry = () =>
              resolve({
                ok: true,
                json: async () => [
                  {
                    id: 'g-recovered',
                    status: 'FINAL',
                    home: 'Boston Celtics',
                    away: 'Los Angeles Lakers',
                    homeScore: 112,
                    awayScore: 104,
                    arena: 'TD Garden',
                    date: '2026-12-10',
                  },
                ],
              });
          })
      );
    globalThis.fetch = fetchMock;

    renderNBAGames();

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeDefined();
    });

    expect(screen.getByText(/Unable to load NBA games right now/i)).toBeDefined();
    expect(screen.queryByText(/No games found matching your search/i)).toBeNull();

    const dailyKey = `games_list_v3_${new Date().toISOString().slice(0, 10)}`;
    expect(getCached(dailyKey)).toBeNull();
    expect(getCached('games_list')).toBeNull();

    const retryBtn = screen.getByRole('button', { name: /Retry/i });
    expect(retryBtn.getAttribute('type')).toBe('button');

    fireEvent.click(retryBtn);

    expect(screen.getByText(/Loading NBA schedules and results/i)).toBeDefined();
    expect(screen.queryByRole('alert')).toBeNull();

    await act(async () => {
      resolveRetry();
    });

    await waitFor(() => {
      expect(screen.getByText('Boston Celtics')).toBeDefined();
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(getCached(dailyKey)?.data).toHaveLength(1);
  });

  it('shows error state instead of empty message on network error', async () => {
    globalThis.fetch = vi.fn().mockRejectedValueOnce(new Error('Network error'));

    renderNBAGames();

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeDefined();
    });

    expect(screen.queryByText(/No games found matching your search/i)).toBeNull();
    expect(screen.getByRole('button', { name: /Retry/i })).toBeDefined();
  });

  it('paginates games list with Load more and resets visible count on filter or search change', async () => {
    const games = [...makeGames(110, 'FINAL'), ...makeGames(3, 'LIVE')];
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => games,
    });

    const { container } = renderNBAGames();

    await waitFor(() => {
      expect(container.querySelectorAll('#games-list .game-card')).toHaveLength(48);
    });

    const loadMoreBtn = screen.getByRole('button', { name: /Load more/i });
    expect(loadMoreBtn.getAttribute('type')).toBe('button');

    fireEvent.click(loadMoreBtn);
    expect(container.querySelectorAll('#games-list .game-card')).toHaveLength(96);

    fireEvent.click(screen.getByRole('button', { name: /Load more/i }));
    expect(container.querySelectorAll('#games-list .game-card')).toHaveLength(110);
    expect(screen.queryByRole('button', { name: /Load more/i })).toBeNull();

    // Switching filters resets visible count back to initial page size
    fireEvent.click(screen.getByRole('button', { name: 'All Games' }));
    expect(container.querySelectorAll('#games-list .game-card')).toHaveLength(48);

    // Expanding again and changing search also resets visible count
    fireEvent.click(screen.getByRole('button', { name: /Load more/i }));
    expect(container.querySelectorAll('#games-list .game-card')).toHaveLength(96);

    fireEvent.change(screen.getByPlaceholderText('Search by team name...'), {
      target: { value: 'Home Team' },
    });
    expect(container.querySelectorAll('#games-list .game-card')).toHaveLength(48);
  });

  it('renders type="button" on all status filter buttons', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [],
    });

    const { container } = renderNBAGames();

    await waitFor(() => {
      expect(screen.getByText(/No games found matching your search/i)).toBeDefined();
    });

    const filterButtons = container.querySelectorAll('#game-status-filters button');
    expect(filterButtons.length).toBe(4);
    filterButtons.forEach((btn) => {
      expect(btn.getAttribute('type')).toBe('button');
    });
  });

  it('computes the daily cache key dynamically across UTC midnight', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T23:59:50Z'));

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => makeGames(1, 'FINAL'),
    });
    globalThis.fetch = fetchMock;

    renderNBAGames();

    await waitFor(() => {
      expect(screen.getByText('Home Team 1')).toBeDefined();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/games?daily=games_list_v3_2026-12-10',
      expect.any(Object)
    );
    expect(getCached('games_list_v3_2026-12-10')?.data).toHaveLength(1);

    cleanup();

    // Advance past UTC midnight
    vi.setSystemTime(new Date('2026-12-11T00:05:00Z'));

    renderNBAGames();

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/games?daily=games_list_v3_2026-12-11',
        expect.any(Object)
      );
    });
    expect(getCached('games_list_v3_2026-12-11')?.data).toHaveLength(1);
  });
});
