// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cachedFetch, cachedResponseFetch, clearCache } from '../../src/utils/cache';

afterEach(() => {
  clearCache();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('cachedFetch', () => {
  it('deduplicates simultaneous requests for the same endpoint', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [{ id: 'game-1', status: 'LIVE' }],
    });

    const results = await Promise.all(
      Array.from({ length: 5 }, () => cachedFetch('/api/nba/games/today', { force: true })),
    );

    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(results).toEqual(Array.from({ length: 5 }, () => [{ id: 'game-1', status: 'LIVE' }]));
  });

  it('returns the local snapshot when the API is unavailable', async () => {
    const snapshot = [{ id: 'cached-game', status: 'FINAL' }];
    localStorage.setItem('airball_cache:/api/nba/games/today', JSON.stringify({
      timestamp: Date.now() - 120_000,
      data: snapshot,
    }));
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('offline'));

    await expect(cachedFetch('/api/nba/games/today', { force: true })).resolves.toEqual(snapshot);
  });
});

describe('cachedResponseFetch', () => {
  it('propagates HTTP 404 responses instead of fabricating status 200', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      json: async () => ({ error: 'Team not found' }),
    });

    const res = await cachedResponseFetch('/api/team/NOPE/info', { force: true });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toEqual({ error: 'Team not found' });
  });

  it('propagates HTTP 500 when no cached snapshot exists', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({ error: 'Server error' }),
    });

    const res = await cachedResponseFetch('/api/team/ERR/info', { force: true });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(500);
  });
});
