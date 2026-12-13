// @vitest-environment jsdom
import { render, screen, fireEvent, cleanup, act, within } from '@testing-library/react';
import { describe, expect, it, afterEach, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import NBAHome from '../../src/pages/nba/NBAHome';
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

function renderNBAHome() {
  return render(
    <MemoryRouter initialEntries={['/nba']}>
      <SportProvider>
        <TimezoneProvider>
          <NBAHome />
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

describe('NBAHome', () => {
  it('clears pbpList immediately on game switch and ignores stale async results from previous game', async () => {
    vi.useFakeTimers();

    let resolveG1Pbp;
    let g1PbpCalls = 0;

    globalThis.fetch = vi.fn((url) => {
      if (url.includes('/api/games/today')) {
        return jsonResponse([
          { id: 'g1', status: 'LIVE', home: 'Celtics', away: 'Lakers', homeAbbr: 'BOS', awayAbbr: 'LAL', homeScore: 50, awayScore: 48 },
          { id: 'g2', status: 'LIVE', home: 'Knicks', away: 'Heat', homeAbbr: 'NYK', awayAbbr: 'MIA', homeScore: 60, awayScore: 58 },
        ]);
      }
      if (url.includes('/api/games/g1/playbyplay')) {
        g1PbpCalls += 1;
        if (g1PbpCalls === 1) {
          return new Promise((resolve) => {
            resolveG1Pbp = () => resolve({
              ok: true,
              status: 200,
              json: async () => [
                { id: 'p-g1-stale', q: 2, time: '04:10', team: 'BOS', type: '3PT', text: 'Stale G1 Play', score: '48-50', highlight: true },
              ],
            });
          });
        }
        return jsonResponse([
          { id: 'p-g1-fast', q: 2, time: '04:10', team: 'BOS', type: '3PT', text: 'G1 Initial Play', score: '48-50', highlight: true },
        ]);
      }
      if (url.includes('/api/games/g2/playbyplay')) {
        return jsonResponse([
          { id: 'p-g2', q: 3, time: '08:22', team: 'NYK', type: '2PT', text: 'G2 Fast Play', score: '58-60', highlight: true },
        ]);
      }
      if (url.includes('/api/games/g1/boxscore') || url.includes('/api/games/g2/boxscore')) {
        return jsonResponse({ home: [], away: [] });
      }
      if (url.includes('/api/games/g1/shots') || url.includes('/api/games/g2/shots')) {
        return jsonResponse([]);
      }
      if (url.includes('/api/games/g1') || url.includes('/api/games/g2')) {
        return jsonResponse({ id: url.includes('g2') ? 'g2' : 'g1' });
      }
      if (url.includes('/api/standings')) {
        return jsonResponse({ Eastern: [], Western: [] });
      }
      return jsonResponse({});
    });

    const { container } = renderNBAHome();

    // Let initial today + g1 detail (with pending g1 pbp) start
    await flushTimersAndEffects();

    fireEvent.click(screen.getByRole('button', { name: /Play-by-Play/i }));

    // Switch immediately to g2 while g1's pbp is still unresolved
    fireEvent.click(document.getElementById('match-card-g2'));

    await flushTimersAndEffects();

    // g2's fast play is visible in the timeline
    expect(within(container.querySelector('.pbp-timeline-box')).getByText('G2 Fast Play')).toBeDefined();

    // Now resolve the stale g1 pbp request — it must NOT overwrite g2's plays
    await act(async () => {
      resolveG1Pbp();
    });
    await flushTimersAndEffects(10);

    expect(within(container.querySelector('.pbp-timeline-box')).getByText('G2 Fast Play')).toBeDefined();
    expect(screen.queryByText('Stale G1 Play')).toBeNull();

    // Now test immediate clear when switching back to g1 while g1's new fetch is pending
    let resolveDelayedG1;
    globalThis.fetch = vi.fn((url) => {
      if (url.includes('/api/games/g1/playbyplay')) {
        return new Promise((resolve) => {
          resolveDelayedG1 = () => resolve({
            ok: true,
            status: 200,
            json: async () => [
              { id: 'p-g1-new', q: 4, time: '01:00', team: 'LAL', type: 'FT', text: 'G1 Fresh Play', score: '90-92', highlight: false },
            ],
          });
        });
      }
      if (url.includes('/api/games/g1/boxscore')) return jsonResponse({ home: [], away: [] });
      if (url.includes('/api/games/g1/shots')) return jsonResponse([]);
      if (url.includes('/api/games/g1')) return jsonResponse({ id: 'g1' });
      return jsonResponse({});
    });

    fireEvent.click(document.getElementById('match-card-g1'));

    // Immediately on switch (before g1 resolves), g2's play must be cleared
    expect(screen.queryByText('G2 Fast Play')).toBeNull();
    expect(screen.getByText(/No play-by-play events recorded yet/i)).toBeDefined();

    await act(async () => {
      resolveDelayedG1();
    });
    await flushTimersAndEffects(10);

    expect(within(container.querySelector('.pbp-timeline-box')).getByText('G1 Fresh Play')).toBeDefined();
  });

  it('preserves boxScore, shots, and line scores across live poll ticks in onData', async () => {
    vi.useFakeTimers();
    const startNow = Date.now();
    let failDetailRefresh = false;

    globalThis.fetch = vi.fn((url) => {
      if (url.includes('/api/games/today')) {
        const isSecondPoll = Date.now() - startNow >= 15_000;
        // Live scoreboard poll returns empty boxScore, empty quarters, 0 OT, and omits shots
        return jsonResponse([
          {
            id: 'g1',
            status: 'LIVE',
            home: 'Boston Celtics',
            away: 'Los Angeles Lakers',
            homeAbbr: 'BOS',
            awayAbbr: 'LAL',
            homeScore: isSecondPoll ? 107 : 105,
            awayScore: 100,
            homeQuarters: [],
            awayQuarters: [],
            homeOvertime: 0,
            awayOvertime: 0,
            boxScore: { home: [], away: [] },
          },
        ]);
      }
      if (failDetailRefresh) {
        return Promise.reject(new Error('transient detail outage'));
      }
      if (url.includes('/api/games/g1/playbyplay')) {
        return jsonResponse([
          { id: 'pbp1', q: 5, time: '02:10', team: 'BOS', type: '3PT', text: 'Tatum three', score: '100-105', highlight: true },
        ]);
      }
      if (url.includes('/api/games/g1/boxscore')) {
        return jsonResponse({
          home: [
            { id: 'p-tatum', name: 'Jayson Tatum', num: '0', pos: 'SF', starter: true, pts: 34, reb: 9, ast: 6, fgm: 12, fga: 22, threePm: 5, threePa: 10, ftm: 5, fta: 6, pf: 2, pm: 11 },
            { id: 'p-pritchard', name: 'Payton Pritchard', num: '11', pos: 'PG', starter: false, pts: 14, reb: 2, ast: 4, fgm: 5, fga: 9, threePm: 4, threePa: 7, ftm: 0, fta: 0, pf: 1, pm: 4 },
          ],
          away: [],
        });
      }
      if (url.includes('/api/games/g1/shots')) {
        return jsonResponse([
          { id: 's1', x: 250, y: 120, made: true, player: 'Jayson Tatum', team: 'HOME', teamAbbr: 'BOS', type: '3PT Jump Shot', pts: 3, q: 4, time: '01:20', dist: '25ft' },
        ]);
      }
      if (url.includes('/api/games/g1')) {
        return jsonResponse({
          id: 'g1',
          homeQuarters: [28, 25, 24, 18],
          awayQuarters: [24, 22, 26, 20],
          homeOvertime: 10,
          awayOvertime: 8,
        });
      }
      if (url.includes('/api/standings')) {
        return jsonResponse({ Eastern: [], Western: [] });
      }
      return jsonResponse({});
    });

    const { container } = renderNBAHome();

    await flushTimersAndEffects();

    // Verify shots, line scores, and boxscore loaded
    expect(within(container.querySelector('.shot-chart-controls')).getByText('All (1)')).toBeDefined();
    const linescore = container.querySelector('.scorebug-linescore-table');
    expect(within(linescore).getByText('28')).toBeDefined();
    expect(within(linescore).getByText('10')).toBeDefined();
    expect(screen.getAllByText('Jayson Tatum').length).toBeGreaterThan(0);

    // Force detail refresh to fail on the next live poll so only onData updates games
    failDetailRefresh = true;
    await flushTimersAndEffects(15_000);

    // Score updated from poll 2
    expect(screen.getAllByText('107').length).toBeGreaterThan(0);
    // Shots, line scores, and boxScore survived onData
    expect(within(container.querySelector('.shot-chart-controls')).getByText('All (1)')).toBeDefined();
    expect(within(container.querySelector('.scorebug-linescore-table')).getByText('28')).toBeDefined();
    expect(within(container.querySelector('.scorebug-linescore-table')).getByText('10')).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: /Box Score/i }));
    const boxTable = container.querySelector('.boxscore-table');
    expect(within(boxTable).getByText('Starters')).toBeDefined();
    expect(within(boxTable).getByText('Bench Reserves')).toBeDefined();
    expect(within(boxTable).getByText('Payton Pritchard')).toBeDefined();
  });

  it('triggers detail, pbp, boxscore, and shots refreshes when a LIVE game polls', async () => {
    vi.useFakeTimers();
    const startNow = Date.now();
    const detailCounts = { game: 0, pbp: 0, box: 0, shots: 0 };

    globalThis.fetch = vi.fn((url) => {
      const isSecondPoll = Date.now() - startNow >= 15_000;
      if (url.includes('/api/games/today')) {
        return jsonResponse([
          { id: 'g-live', status: 'LIVE', home: 'Celtics', away: 'Heat', homeAbbr: 'BOS', awayAbbr: 'MIA', homeScore: 80, awayScore: 78 },
        ]);
      }
      if (url.includes('/api/games/g-live/playbyplay')) {
        detailCounts.pbp += 1;
        return jsonResponse([
          { id: isSecondPoll ? 'play-2' : 'play-1', q: 4, time: '03:00', team: 'BOS', type: '2PT', text: isSecondPoll ? 'Second Poll Play' : 'First Poll Play', score: '78-80', highlight: true },
        ]);
      }
      if (url.includes('/api/games/g-live/boxscore')) {
        detailCounts.box += 1;
        return jsonResponse({ home: [], away: [] });
      }
      if (url.includes('/api/games/g-live/shots')) {
        detailCounts.shots += 1;
        return jsonResponse([]);
      }
      if (url.includes('/api/games/g-live')) {
        detailCounts.game += 1;
        return jsonResponse({ id: 'g-live' });
      }
      if (url.includes('/api/standings')) {
        return jsonResponse({ Eastern: [], Western: [] });
      }
      return jsonResponse({});
    });

    const { container } = renderNBAHome();

    await flushTimersAndEffects();

    expect(detailCounts).toEqual({ game: 1, pbp: 1, box: 1, shots: 1 });
    fireEvent.click(screen.getByRole('button', { name: /Play-by-Play/i }));
    expect(within(container.querySelector('.pbp-timeline-box')).getByText('First Poll Play')).toBeDefined();

    // Advance 15s for the next live poll tick
    await flushTimersAndEffects(15_000);

    expect(detailCounts).toEqual({ game: 2, pbp: 2, box: 2, shots: 2 });
    expect(within(container.querySelector('.pbp-timeline-box')).getByText('Second Poll Play')).toBeDefined();
  });

  it('resets scoreFlashing to false after 800ms even if activeGame reference updates within 800ms', async () => {
    vi.useFakeTimers();
    const startNow = Date.now();
    let resolveDelayedBox;

    globalThis.fetch = vi.fn((url) => {
      const scoredYet = Date.now() - startNow >= 15_000;
      if (url.includes('/api/games/today')) {
        return jsonResponse([
          {
            id: 'g-flash',
            status: 'LIVE',
            home: 'Celtics',
            away: 'Lakers',
            homeAbbr: 'BOS',
            awayAbbr: 'LAL',
            homeScore: scoredYet ? 103 : 100,
            awayScore: 98,
          },
        ]);
      }
      if (url.includes('/api/games/g-flash/boxscore')) {
        if (scoredYet) {
          return new Promise((resolve) => {
            resolveDelayedBox = () => resolve({
              ok: true,
              status: 200,
              json: async () => ({
                home: [{ id: 'p1', name: 'Jaylen Brown', num: '7', pos: 'SG', starter: true, pts: 28 }],
                away: [],
              }),
            });
          });
        }
        return jsonResponse({ home: [], away: [] });
      }
      if (url.includes('/api/games/g-flash/playbyplay')) return jsonResponse([]);
      if (url.includes('/api/games/g-flash/shots')) return jsonResponse([]);
      if (url.includes('/api/games/g-flash')) return jsonResponse({ id: 'g-flash' });
      if (url.includes('/api/standings')) return jsonResponse({ Eastern: [], Western: [] });
      return jsonResponse({});
    });

    const { container } = renderNBAHome();

    // Initial poll sets baseline 100-98
    await flushTimersAndEffects();
    expect(container.querySelector('.scorebug-numbers-row.animate-score-flash')).toBeNull();

    // Second poll at 15s updates score to 103-98 and leaves boxscore pending
    await flushTimersAndEffects(15_000);
    expect(container.querySelector('.scorebug-numbers-row.animate-score-flash')).not.toBeNull();

    // 200ms later (within 800ms), resolve boxscore so activeGame gets a new object reference
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
      resolveDelayedBox();
    });
    await flushTimersAndEffects(10);
    expect(screen.getByText('Jaylen Brown')).toBeDefined();

    // Advance past the remaining ~600ms of the 800ms flash timer
    await act(async () => {
      await vi.advanceTimersByTimeAsync(650);
    });
    expect(container.querySelector('.scorebug-numbers-row.animate-score-flash')).toBeNull();
  });

  it('supports OT periods, FT/3PT/FOUL/TIMEOUT badges, and HOME/AWAY or abbr teams in Play-by-Play', async () => {
    vi.useFakeTimers();

    globalThis.fetch = vi.fn((url) => {
      if (url.includes('/api/games/today')) {
        return jsonResponse([
          { id: 'g-pbp', status: 'FINAL', home: 'Celtics', away: 'Lakers', homeAbbr: 'BOS', awayAbbr: 'LAL', homeScore: 120, awayScore: 118 },
        ]);
      }
      if (url.includes('/api/games/g-pbp/playbyplay')) {
        return jsonResponse([
          { id: '1', q: 5, time: '00:12', team: 'BOS', type: '3PT', text: 'OT Winner', score: '118-120', highlight: true },
          { id: '2', q: 4, time: '01:05', team: 'AWAY', type: 'FT', text: 'Free throw made', score: '115-117', highlight: true },
          { id: '3', q: 4, time: '02:00', team: 'HOME', type: 'TIMEOUT', text: 'Boston timeout', score: '114-117', highlight: false },
          { id: '4', q: 1, time: '09:00', team: '', type: 'FOUL', text: 'Loose ball foul', score: '6-8', highlight: false },
        ]);
      }
      if (url.includes('/api/games/g-pbp/boxscore')) return jsonResponse({ home: [], away: [] });
      if (url.includes('/api/games/g-pbp/shots')) return jsonResponse([]);
      if (url.includes('/api/games/g-pbp')) return jsonResponse({ id: 'g-pbp' });
      if (url.includes('/api/standings')) return jsonResponse({ Eastern: [], Western: [] });
      return jsonResponse({});
    });

    const { container } = renderNBAHome();

    await flushTimersAndEffects();

    fireEvent.click(screen.getByRole('button', { name: /Play-by-Play/i }));

    const timeline = container.querySelector('.pbp-timeline-box');
    expect(within(timeline).getByText('OT Winner')).toBeDefined();
    expect(within(timeline).getByText('Free throw made')).toBeDefined();
    expect(within(timeline).getByText('Boston timeout')).toBeDefined();
    expect(within(timeline).getByText('Loose ball foul')).toBeDefined();
    expect(within(timeline).getByText('OT')).toBeDefined();
    expect(within(timeline).getByText('LAL')).toBeDefined();

    // Filter by OT
    fireEvent.click(screen.getByRole('button', { name: 'OT' }));
    expect(within(timeline).getByText('OT Winner')).toBeDefined();
    expect(within(timeline).queryByText('Free throw made')).toBeNull();
  });
});
