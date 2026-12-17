// @vitest-environment jsdom
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { describe, expect, it, afterEach, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { NFLBoxScore } from '../../src/components/nfl/NFLBoxScoreAndDrives';
import { NFLTopPerformers } from '../../src/components/nfl/NFLSidebarWidgets';
import NFLGameDetail from '../../src/pages/nfl/NFLGameDetail';
import UFCFightCard from '../../src/components/ufc/UFCFightCard';
import UFCMatchupModal from '../../src/components/ufc/UFCMatchupModal';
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

function jsonResponse(payload, ok = true, status = 200) {
  return Promise.resolve({
    ok,
    status,
    json: async () => payload,
  });
}

function wrapProviders(ui, initialEntries = ['/']) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <SportProvider>
        <TimezoneProvider>{ui}</TimezoneProvider>
      </SportProvider>
    </MemoryRouter>,
  );
}

describe('NFL CIR wiring', () => {
  const baseGame = {
    id: 'nfl-1',
    status: 'FINAL',
    away: 'Kansas City Chiefs',
    home: 'Buffalo Bills',
    awayAbbr: 'KC',
    homeAbbr: 'BUF',
    awayScore: 27,
    homeScore: 24,
  };

  it('keeps CIR column hidden when players lack cirRating and liveRatings', () => {
    const boxScore = {
      away: {
        passing: [
          { id: 'qb-1', name: 'Patrick Mahomes', pos: 'QB', cmpAtt: '24/33', yds: 268, td: 2, int: 0, rating: '112.4', sck: 1 },
        ],
      },
      home: { passing: [] },
    };

    const { container } = wrapProviders(<NFLBoxScore game={baseGame} boxScore={boxScore} detailLoading={false} />);
    expect(screen.queryByRole('columnheader', { name: 'CIR' })).toBeNull();
    expect(screen.getByRole('columnheader', { name: 'QBR' })).toBeDefined();
    expect(screen.getByText('112.4')).toBeDefined();
    expect(container.querySelector('.cir-badge')).toBeNull();
  });

  it('renders CIR RatingBadge alongside untouched QBR and never confuses passer rating with CIR', () => {
    const boxScore = {
      away: {
        passing: [
          {
            id: 'qb-1',
            name: 'Patrick Mahomes',
            pos: 'QB',
            cmpAtt: '24/33',
            yds: 268,
            td: 2,
            int: 0,
            rating: '112.4',
            cirRating: 8.8,
            sck: 1,
          },
          {
            id: 'qb-2',
            name: 'Carson Wentz',
            pos: 'QB',
            cmpAtt: '2/4',
            yds: 18,
            td: 0,
            int: 0,
            rating: '75.0',
            sck: 0,
          },
        ],
      },
      home: { passing: [] },
    };

    wrapProviders(
      <NFLBoxScore
        game={baseGame}
        boxScore={boxScore}
        detailLoading={false}
        liveRatings={{ 'qb-1': { rating: 9.1, delta: 0.3, has_participated: true } }}
        lastDeltas={{ 'qb-1': 0.3 }}
      />,
    );

    expect(screen.getByRole('columnheader', { name: 'CIR' })).toBeDefined();
    expect(screen.getByRole('columnheader', { name: 'QBR' })).toBeDefined();
    expect(screen.getByText('112.4')).toBeDefined();
    expect(screen.getByText('75.0')).toBeDefined();

    const mahomesBadge = screen.getByRole('button', { name: /Patrick Mahomes rating 9\.1/i });
    expect(mahomesBadge.className).toContain('cir-tier-elite');
    expect(mahomesBadge.textContent).toContain('9.1');

    // Carson Wentz has passer rating 75.0 but NO cirRating and NO liveRatings -> must render inactive '—'
    const wentzBadge = screen.getByRole('button', { name: /Carson Wentz rating —, Did not participate/i });
    expect(wentzBadge.className).toContain('cir-tier-inactive');
  });

  it('renders inline CIR RatingBadge in NFLTopPerformers when cirRating or liveRatings is present', () => {
    const performers = {
      passing: [
        { id: 'qb-1', name: 'Patrick Mahomes', team: 'KC', pos: 'QB', yards: 268, tds: 2, cirRating: 8.6 },
        { id: 'qb-2', name: 'Backup QB', team: 'KC', pos: 'QB', yards: 18, tds: 0 },
      ],
    };

    wrapProviders(
      <NFLTopPerformers
        performers={performers}
        game={baseGame}
        liveRatings={{ 'qb-2': { rating: 6.4, has_participated: true } }}
      />,
    );

    expect(screen.getByRole('button', { name: /Patrick Mahomes rating 8\.6/i })).toBeDefined();
    expect(screen.getByRole('button', { name: /Backup QB rating 6\.4/i })).toBeDefined();
  });

  it('wires useLiveRatings in NFLGameDetail and passes liveRatings to NFLBoxScore', async () => {
    globalThis.fetch = vi.fn((url) => {
      const s = String(url);
      if (s.includes('/api/nfl/games/nfl-detail-1')) {
        return jsonResponse({
          id: 'nfl-detail-1',
          status: 'FINAL',
          away: 'Kansas City Chiefs',
          home: 'Buffalo Bills',
          awayAbbr: 'KC',
          homeAbbr: 'BUF',
          awayScore: 27,
          homeScore: 24,
          quarter: 'FINAL',
          arena: 'Arrowhead Stadium',
          date: '2026-12-10',
          boxScore: {
            away: {
              passing: [
                { id: 'qb-kc', name: 'Patrick Mahomes', pos: 'QB', cmpAtt: '24/33', yds: 268, td: 2, int: 0, qbr: '112.4', sck: 1 },
              ],
            },
            home: { passing: [] },
          },
        });
      }
      if (s.includes('/api/matches/nfl-detail-1/ratings')) {
        expect(s).toContain('sport=nfl');
        return jsonResponse({
          type: 'RATING_SNAPSHOT',
          match_id: 'nfl-detail-1',
          players: {
            'qb-kc': { rating: 9.0, delta: 0.2, has_participated: true },
          },
        });
      }
      return jsonResponse({});
    });

    render(
      <MemoryRouter initialEntries={['/nfl/games/nfl-detail-1']}>
        <SportProvider>
          <TimezoneProvider>
            <Routes>
              <Route path="/nfl/games/:gameId" element={<NFLGameDetail />} />
            </Routes>
          </TimezoneProvider>
        </SportProvider>
      </MemoryRouter>,
    );

    const boxTab = await screen.findByRole('tab', { name: 'Player Box Score' });
    fireEvent.click(boxTab);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Patrick Mahomes rating 9\.0/i })).toBeDefined();
    });
    expect(screen.getByText('112.4')).toBeDefined();
  });
});

describe('UFC CIR wiring', () => {
  it('renders CIR RatingBadge in UFCFightCard when cirRating is present without nested button elements', () => {
    const event = {
      id: 'ufc-ev-1',
      name: 'UFC 320',
      status: 'COMPLETED',
      date: '2026-10-10',
      mainCard: [
        {
          id: 'bout-1',
          weightClass: 'Lightweight',
          rounds: 5,
          fighter1: { id: 'f1', name: 'Islam Makhachev', record: '26-1-0', winner: true, cirRating: 9.1 },
          fighter2: { id: 'f2', name: 'Arman Tsarukyan', record: '22-3-0', winner: false, cirRating: 6.8 },
          method: 'Submission',
          round: 3,
          time: '2:45',
        },
      ],
    };

    const { container } = wrapProviders(
      <UFCFightCard event={event} loading={false} onSelectBout={vi.fn()} />,
    );

    const boutBtn = container.querySelector('.ufc-center-bout-btn');
    expect(boutBtn).not.toBeNull();
    // Ensure no nested <button> inside BoutRow <button>
    expect(boutBtn.querySelectorAll('button').length).toBe(0);

    const f1Badge = within(boutBtn).getByLabelText(/Islam Makhachev rating 9\.1/i);
    const f2Badge = within(boutBtn).getByLabelText(/Arman Tsarukyan rating 6\.8/i);
    expect(f1Badge.className).toContain('cir-tier-elite');
    expect(f2Badge.className).toContain('cir-tier-solid');
  });

  it('fetches bout CIR ratings in UFCMatchupModal for completed/live bouts and displays badges in header', async () => {
    const bout = {
      id: 'bout-completed-1',
      weightClass: 'Lightweight',
      rounds: 5,
      fighter1: { id: 'f1', name: 'Islam Makhachev', record: '26-1-0', winner: true },
      fighter2: { id: 'f2', name: 'Arman Tsarukyan', record: '22-3-0', winner: false },
    };
    const event = { id: 'ev-1', name: 'UFC 320', status: 'COMPLETED' };

    const fetchSpy = vi.fn((url) => {
      const s = String(url);
      if (s.includes('/api/ufc/matchup')) {
        return jsonResponse({
          fighter1: { id: 'f1', name: 'Islam Makhachev', record: '26-1-0' },
          fighter2: { id: 'f2', name: 'Arman Tsarukyan', record: '22-3-0' },
        });
      }
      if (s.includes('/api/matches/bout-completed-1/ratings')) {
        expect(s).toContain('sport=ufc');
        return jsonResponse({
          type: 'RATING_SNAPSHOT',
          match_id: 'bout-completed-1',
          players: {
            f1: { rating: 8.9, delta: 0.4, has_participated: true },
            f2: { rating: 6.5, delta: -0.2, has_participated: true },
          },
        });
      }
      return jsonResponse({});
    });
    globalThis.fetch = fetchSpy;

    wrapProviders(<UFCMatchupModal bout={bout} event={event} onClose={vi.fn()} />);

    const dialog = await screen.findByRole('dialog');
    await waitFor(() => {
      expect(within(dialog).getByRole('button', { name: /Islam Makhachev rating 8\.9/i })).toBeDefined();
      expect(within(dialog).getByRole('button', { name: /Arman Tsarukyan rating 6\.5/i })).toBeDefined();
    });
  });

  it('does not fetch /api/matches/:id/ratings for UPCOMING bouts in UFCMatchupModal', async () => {
    const bout = {
      id: 'bout-upcoming-1',
      weightClass: 'Lightweight',
      rounds: 5,
      fighter1: { id: 'f1', name: 'Conor McGregor', record: '22-6-0' },
      fighter2: { id: 'f2', name: 'Dustin Poirier', record: '30-9-0' },
    };
    const event = { id: 'ev-2', name: 'UFC 325', status: 'UPCOMING' };

    const fetchSpy = vi.fn(() => jsonResponse({ fighter1: bout.fighter1, fighter2: bout.fighter2 }));
    globalThis.fetch = fetchSpy;

    wrapProviders(<UFCMatchupModal bout={bout} event={event} onClose={vi.fn()} />);

    await screen.findByRole('dialog');
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(expect.stringContaining('/api/ufc/matchup'), expect.anything());
    });

    const urls = fetchSpy.mock.calls.map(([u]) => String(u));
    expect(urls.some((u) => u.includes('/ratings'))).toBe(false);
  });
});
