// @vitest-environment jsdom
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import { describe, expect, it, afterEach, vi } from 'vitest';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import FourFactors from '../../src/components/FourFactors';
import { useFighterPhoto } from '../../src/utils/useFighterPhoto';
import { useTeamLogos } from '../../src/utils/useTeamLogos';
import UFCCompare from '../../src/pages/ufc/UFCCompare';
import NBAHome from '../../src/pages/nba/NBAHome';
import { SportProvider } from '../../src/context/SportContext';
import { TimezoneProvider } from '../../src/context/TimezoneContext';

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe('FourFactors null/partial stats safety', () => {
  it('renders without crashing when only one team has fgPct', () => {
    render(
      <FourFactors
        awayName="Celtics"
        homeName="Lakers"
        stats={{ fgPct: { away: 52.4, home: null } }}
      />
    );

    expect(screen.getByText('Celtics 52.4%')).toBeDefined();
    expect(screen.getAllByText('Lakers —').length).toBeGreaterThan(0);
  });
});

function FighterPhotoProbe({ name }) {
  const url = useFighterPhoto(name);
  return <div data-testid="fighter-photo">{url}</div>;
}

describe('useFighterPhoto reactivity', () => {
  it('fetches and updates photo when name prop changes', async () => {
    globalThis.fetch = vi.fn((url) => {
      if (url.includes('Fighter%20One')) {
        return Promise.resolve({ ok: true, json: async () => ({ photoUrl: 'https://img/one.png' }) });
      }
      if (url.includes('Fighter%20Two')) {
        return Promise.resolve({ ok: true, json: async () => ({ photoUrl: 'https://img/two.png' }) });
      }
      return Promise.resolve({ ok: true, json: async () => ({ photoUrl: '' }) });
    });

    const { rerender } = render(<FighterPhotoProbe name="Fighter One" />);
    await waitFor(() => {
      expect(screen.getByTestId('fighter-photo').textContent).toBe('https://img/one.png');
    });

    rerender(<FighterPhotoProbe name="Fighter Two" />);
    await waitFor(() => {
      expect(screen.getByTestId('fighter-photo').textContent).toBe('https://img/two.png');
    });
  });
});

function TeamLogosProbe({ sport }) {
  const logos = useTeamLogos(sport);
  return <div data-testid="team-logos">{JSON.stringify(logos)}</div>;
}

describe('useTeamLogos reactivity', () => {
  it('fetches new logos when sport prop changes', async () => {
    globalThis.fetch = vi.fn((url) => {
      if (url.includes('/api/nba/teams/logos')) {
        return Promise.resolve({ ok: true, json: async () => ({ LAL: 'https://img/lal.png' }) });
      }
      if (url.includes('/api/nfl/teams/logos')) {
        return Promise.resolve({ ok: true, json: async () => ({ KC: 'https://img/kc.png' }) });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });

    const { rerender } = render(<TeamLogosProbe sport="nba" />);
    await waitFor(() => {
      expect(screen.getByTestId('team-logos').textContent).toContain('LAL');
    });

    rerender(<TeamLogosProbe sport="nfl" />);
    await waitFor(() => {
      expect(screen.getByTestId('team-logos').textContent).toContain('KC');
    });
  });
});

function CompareNavHarness() {
  const navigate = useNavigate();
  return (
    <>
      <button onClick={() => navigate('/ufc/compare?f1=alex-pereira&f2=israel-adesanya')}>
        Go Pereira vs Adesanya
      </button>
      <UFCCompare />
    </>
  );
}

describe('UFCCompare searchParams synchronization', () => {
  it('updates comparison when URL searchParams change via navigation', async () => {
    globalThis.fetch = vi.fn((url) => {
      if (url.includes('/api/ufc/fighters?')) {
        return Promise.resolve({
          ok: true,
          json: async () => ([
            { id: 'conor-mcgregor', name: 'Conor McGregor', record: '22-6' },
            { id: 'dustin-poirier', name: 'Dustin Poirier', record: '30-9' },
            { id: 'alex-pereira', name: 'Alex Pereira', record: '11-2' },
            { id: 'israel-adesanya', name: 'Israel Adesanya', record: '24-4' },
          ]),
        });
      }
      if (url.includes('fighter1=alex-pereira')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            fighter1: { id: 'alex-pereira', name: 'Alex Pereira', record: '11-2', division: 'Light Heavyweight' },
            fighter2: { id: 'israel-adesanya', name: 'Israel Adesanya', record: '24-4', division: 'Middleweight' },
            stats_comparison: {},
            advantages: { fighter1: [], fighter2: [] },
          }),
        });
      }
      return Promise.resolve({
        ok: true,
        json: async () => ({
          fighter1: { id: 'conor-mcgregor', name: 'Conor McGregor', record: '22-6', division: 'Lightweight' },
          fighter2: { id: 'dustin-poirier', name: 'Dustin Poirier', record: '30-9', division: 'Lightweight' },
          stats_comparison: {},
          advantages: { fighter1: [], fighter2: [] },
        }),
      });
    });

    render(
      <MemoryRouter initialEntries={['/ufc/compare?f1=conor-mcgregor&f2=dustin-poirier']}>
        <SportProvider>
          <CompareNavHarness />
        </SportProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getAllByText('Conor McGregor').length).toBeGreaterThan(0);
    });

    fireEvent.click(screen.getByText('Go Pereira vs Adesanya'));

    await waitFor(() => {
      expect(screen.getAllByText('Alex Pereira').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Israel Adesanya').length).toBeGreaterThan(0);
    });
  });
});

describe('NBAHome box score 3PT fields', () => {
  it('displays threePm-threePa from backend boxscore payload', async () => {
    globalThis.fetch = vi.fn((url) => {
      if (url.includes('/api/games/today')) {
        return Promise.resolve({
          ok: true,
          json: async () => ([
            {
              id: 'g1',
              status: 'FINAL',
              home: 'Boston Celtics',
              away: 'Los Angeles Lakers',
              homeAbbr: 'BOS',
              awayAbbr: 'LAL',
              homeScore: 112,
              awayScore: 104,
            },
          ]),
        });
      }
      if (url.includes('/api/games/g1/boxscore')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            home: [
              {
                name: 'Jayson Tatum',
                num: '0',
                pos: 'SF',
                starter: true,
                pts: 30,
                reb: 8,
                ast: 5,
                fgm: 10,
                fga: 20,
                threePm: 4,
                threePa: 9,
                ftm: 6,
                fta: 6,
                pf: 2,
                pm: 12,
              },
            ],
            away: [],
          }),
        });
      }
      if (url.includes('/api/standings')) {
        return Promise.resolve({ ok: true, json: async () => ({ Eastern: [], Western: [] }) });
      }
      if (url.includes('/api/nba/teams/logos')) {
        return Promise.resolve({ ok: true, json: async () => ({}) });
      }
      if (url.includes('/api/games/g1/playbyplay') || url.includes('/api/games/g1/shots')) {
        return Promise.resolve({ ok: true, json: async () => ([]) });
      }
      if (url.includes('/api/games/g1')) {
        return Promise.resolve({ ok: true, json: async () => ({ id: 'g1' }) });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });

    render(
      <MemoryRouter initialEntries={['/nba']}>
        <SportProvider>
          <TimezoneProvider>
            <NBAHome />
          </TimezoneProvider>
        </SportProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Jayson Tatum')).toBeDefined();
    });

    fireEvent.click(screen.getByText('Box Score (+/-)'));

    await waitFor(() => {
      expect(screen.getByText('4-9')).toBeDefined();
    });
  });
});
