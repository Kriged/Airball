// @vitest-environment jsdom
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { describe, expect, it, afterEach, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import UFCHome from '../../src/pages/ufc/UFCHome';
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

function renderUFCHome() {
  return render(
    <MemoryRouter initialEntries={['/ufc']}>
      <SportProvider>
        <TimezoneProvider>
          <UFCHome />
        </TimezoneProvider>
      </SportProvider>
    </MemoryRouter>
  );
}

const MOCK_CALENDAR = {
  defaultEventId: 'ev-upcoming',
  pastMonths: 6,
  events: [
    {
      id: 'ev-past',
      name: 'UFC 320: Past Event',
      date: '2026-10-10',
      isoDate: '2026-10-10T22:00:00Z',
      startTime: '2026-10-10T22:00:00Z',
      venue: 'T-Mobile Arena, Las Vegas',
      status: 'COMPLETED',
      prelimsAnnounced: true,
      mainCard: [
        {
          id: 'b-past-1',
          weightClass: 'Lightweight',
          rounds: 5,
          fighter1: { id: '1', name: 'Islam Makhachev', record: '26-1-0', winner: true, photoUrl: 'https://example.com/1.png' },
          fighter2: { id: '2', name: 'Arman Tsarukyan', record: '22-3-0', winner: false, photoUrl: 'https://example.com/2.png' },
          method: 'Submission',
          round: 3,
          time: '2:45',
        },
      ],
      prelims: [
        {
          id: 'b-past-p1',
          weightClass: 'Bantamweight',
          rounds: 3,
          fighter1: { id: '3', name: 'Merab Dvalishvili', record: '18-4-0', winner: true, photoUrl: 'https://example.com/3.png' },
          fighter2: { id: '4', name: 'Cory Sandhagen', record: '17-5-0', winner: false, photoUrl: 'https://example.com/4.png' },
          method: 'Decision',
          round: 3,
          time: '5:00',
        },
      ],
    },
    {
      id: 'ev-upcoming',
      name: 'UFC 325: Next Fight Night',
      date: '2026-12-13',
      isoDate: '2026-12-13',
      startTime: '2026-12-13',
      venue: 'Madison Square Garden, New York',
      status: 'UPCOMING',
      prelimsAnnounced: true,
      mainCard: [
        {
          id: 'b-main-1',
          weightClass: 'Lightweight',
          rounds: 5,
          isMainEvent: true,
          fighter1: { id: '3022601', name: 'Conor McGregor', record: '22-6-0', photoUrl: 'https://example.com/conor.png' },
          fighter2: { id: '3031559', name: 'Dustin Poirier', record: '30-9-0', photoUrl: 'https://example.com/dustin.png' },
          result: '10:00 PM EST',
        },
      ],
      prelims: [
        {
          id: 'b-prelim-1',
          weightClass: 'Welterweight',
          rounds: 3,
          fighter1: { id: '101', name: 'Jack Della Maddalena', record: '17-2-0', photoUrl: 'https://example.com/jdm.png' },
          fighter2: { id: '102', name: 'Shavkat Rakhmonov', record: '18-0-0', photoUrl: 'https://example.com/shavkat.png' },
          result: '8:00 PM EST',
        },
      ],
    },
    {
      id: 'ev-future-no-prelims',
      name: 'UFC Fight Night: Holiday Card',
      date: '2026-12-25',
      isoDate: '2026-12-25',
      startTime: '2026-12-25',
      venue: 'UFC Apex, Las Vegas',
      status: 'UPCOMING',
      prelimsAnnounced: false,
      mainCard: [
        {
          id: 'b-fut-1',
          weightClass: 'Middleweight',
          rounds: 5,
          fighter1: { id: '201', name: 'Israel Adesanya', record: '24-4-0', photoUrl: 'https://example.com/izzy.png' },
          fighter2: { id: '202', name: 'Sean Strickland', record: '29-6-0', photoUrl: 'https://example.com/sean.png' },
        },
      ],
      prelims: [],
    },
  ],
};

const MOCK_MATCHUP = {
  fighter1: {
    id: '3022601',
    name: 'Conor McGregor',
    nickname: 'The Notorious',
    age: 36,
    height: '5\' 9"',
    weight: '155 lbs',
    reach: '74"',
    stance: 'Southpaw',
    record: '22-6-0',
    photoUrl: 'https://example.com/conor.png',
    lastFiveFights: [
      {
        event: 'UFC 264',
        date: '2021-07-10',
        opponent: 'Dustin Poirier',
        result: 'L',
        method: 'KO/TKO',
        round: 1,
        time: '5:00',
      },
      {
        event: 'UFC 246',
        date: '2020-01-18',
        opponent: 'Donald Cerrone',
        result: 'W',
        method: 'KO/TKO',
        round: 1,
        time: '0:40',
      },
    ],
  },
  fighter2: {
    id: '3031559',
    name: 'Dustin Poirier',
    nickname: 'The Diamond',
    age: 35,
    height: '5\' 9"',
    weight: '155 lbs',
    reach: '72"',
    stance: 'Southpaw',
    record: '30-9-0',
    photoUrl: 'https://example.com/dustin.png',
    lastFiveFights: [
      {
        event: 'UFC 302',
        date: '2024-06-01',
        opponent: 'Islam Makhachev',
        result: 'L',
        method: 'Submission',
        round: 5,
        time: '2:42',
      },
      {
        event: 'UFC 299',
        date: '2024-03-09',
        opponent: 'Benoit Saint Denis',
        result: 'W',
        method: 'KO/TKO',
        round: 2,
        time: '2:32',
      },
    ],
  },
};

const MOCK_BOUT_STATS = {
  boutId: 'b-past-1',
  eventId: 'ev-past',
  available: true,
  source: 'espn_core',
  fighter1: {
    id: '1',
    name: 'Islam Makhachev',
    stats: {
      knockdowns: 1,
      sigStrikesLanded: 42,
      sigStrikesAttempted: 78,
      totalStrikesLanded: 68,
      totalStrikesAttempted: 105,
      takedownsLanded: 3,
      takedownsAttempted: 5,
      submissions: 2,
      reversals: 0,
      controlTime: '4:12',
      headStrikesLanded: 24,
      headStrikesAttempted: 52,
      bodyStrikesLanded: 12,
      bodyStrikesAttempted: 18,
      legStrikesLanded: 6,
      legStrikesAttempted: 8,
      distanceStrikesLanded: 28,
      distanceStrikesAttempted: 58,
      clinchStrikesLanded: 6,
      clinchStrikesAttempted: 8,
      groundStrikesLanded: 8,
      groundStrikesAttempted: 12,
    },
  },
  fighter2: {
    id: '2',
    name: 'Arman Tsarukyan',
    stats: {
      knockdowns: 0,
      sigStrikesLanded: 31,
      sigStrikesAttempted: 66,
      totalStrikesLanded: 44,
      totalStrikesAttempted: 80,
      takedownsLanded: 1,
      takedownsAttempted: 4,
      submissions: 0,
      reversals: 1,
      controlTime: '1:05',
      headStrikesLanded: 16,
      headStrikesAttempted: 44,
      bodyStrikesLanded: 9,
      bodyStrikesAttempted: 14,
      legStrikesLanded: 6,
      legStrikesAttempted: 8,
      distanceStrikesLanded: 25,
      distanceStrikesAttempted: 56,
      clinchStrikesLanded: 4,
      clinchStrikesAttempted: 7,
      groundStrikesLanded: 2,
      groundStrikesAttempted: 3,
    },
  },
};

function installUfcFetchMock() {
  const fetchSpy = vi.fn((url) => {
    if (url.includes('/api/ufc/calendar')) {
      return jsonResponse(MOCK_CALENDAR);
    }
    if (url.includes('/api/ufc/matchup')) {
      return jsonResponse(MOCK_MATCHUP);
    }
    if (url.includes('/api/ufc/bouts/') && url.includes('/stats')) {
      return jsonResponse(MOCK_BOUT_STATS);
    }
    if (url.includes('/api/ufc/fighter/')) {
      return jsonResponse({ photoUrl: '' });
    }
    return jsonResponse({});
  });
  globalThis.fetch = fetchSpy;
  return fetchSpy;
}

describe('UFCHome', () => {
  it('renders compact day + month date chips with NO year', async () => {
    installUfcFetchMock();
    renderUFCHome();

    const strip = await screen.findByRole('region', { name: /UFC Event Calendar/i });
    const chip13 = await within(strip).findByRole('button', { name: '13 Dec' });
    const chip25 = await within(strip).findByRole('button', { name: '25 Dec' });

    expect(chip13).toBeDefined();
    expect(chip25).toBeDefined();

    const chipButtons = strip.querySelectorAll('.ufc-center-date-chip');
    expect(chipButtons.length).toBe(3);
    chipButtons.forEach((btn) => {
      expect(btn.textContent).not.toMatch(/\b20\d{2}\b/);
    });
  });

  it('defaults to defaultEventId and displays both Main Card and Prelims', async () => {
    installUfcFetchMock();
    renderUFCHome();

    expect(await screen.findByRole('heading', { name: 'UFC 325: Next Fight Night' })).toBeDefined();
    expect(screen.getByRole('heading', { name: 'Main Card' })).toBeDefined();
    expect(screen.getByRole('heading', { name: 'Prelims' })).toBeDefined();
    expect(screen.getByText('Conor McGregor')).toBeDefined();
    expect(screen.getByText('Shavkat Rakhmonov')).toBeDefined();
  });

  it('switches to another date chip with prelimsAnnounced=false and renders ONLY Main Card', async () => {
    installUfcFetchMock();
    renderUFCHome();

    await screen.findByRole('heading', { name: 'UFC 325: Next Fight Night' });

    const chip25 = screen.getByRole('button', { name: '25 Dec' });
    fireEvent.click(chip25);

    expect(await screen.findByRole('heading', { name: 'UFC Fight Night: Holiday Card' })).toBeDefined();
    expect(screen.getByRole('heading', { name: 'Main Card' })).toBeDefined();
    expect(screen.queryByRole('heading', { name: 'Prelims' })).toBeNull();
    expect(screen.getByText('Israel Adesanya')).toBeDefined();
  });

  it('opens the matchup modal on bout click, calls /api/ufc/matchup, displays stats and both fighters Last 5 Fights', async () => {
    const fetchSpy = installUfcFetchMock();
    renderUFCHome();

    const boutBtn = await screen.findByRole('button', {
      name: /Compare Conor McGregor versus Dustin Poirier/i,
    });
    fireEvent.click(boutBtn);

    const dialog = await screen.findByRole('dialog');

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('/api/ufc/matchup'),
        expect.anything()
      );
    });

    // Comparison stats: Reach, Height, Age, Record
    expect(within(dialog).getByText('Reach')).toBeDefined();
    expect(within(dialog).getByText('74"')).toBeDefined();
    expect(within(dialog).getByText('72"')).toBeDefined();
    expect(within(dialog).getByText('Height')).toBeDefined();
    expect(within(dialog).getByText('Age')).toBeDefined();
    expect(within(dialog).getByText('36')).toBeDefined();
    expect(within(dialog).getByText('35')).toBeDefined();
    expect(within(dialog).getByText('Record')).toBeDefined();

    // Both fighters' Last 5 Fights
    expect(within(dialog).getByText("Conor McGregor's Last 5 Fights")).toBeDefined();
    expect(within(dialog).getByText("Dustin Poirier's Last 5 Fights")).toBeDefined();
    expect(await within(dialog).findByText('Donald Cerrone')).toBeDefined();
    expect(await within(dialog).findByText('Islam Makhachev')).toBeDefined();

    // Upcoming bout shows graceful empty state for fight statistics
    expect(within(dialog).getByText('Fight Statistics')).toBeDefined();
    expect(within(dialog).getByText('Fight statistics will be available once this bout begins.')).toBeDefined();
  });

  it('displays official fight statistics for completed bouts inside the matchup modal', async () => {
    const fetchSpy = installUfcFetchMock();
    renderUFCHome();

    const pastChip = await screen.findByTitle(/UFC 320: Past Event/i);
    fireEvent.click(pastChip);

    const boutBtn = await screen.findByRole('button', {
      name: /Compare Islam Makhachev versus Arman Tsarukyan/i,
    });
    fireEvent.click(boutBtn);

    const dialog = await screen.findByRole('dialog');

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('/api/ufc/bouts/b-past-1/stats'),
        expect.anything()
      );
    });

    expect(await within(dialog).findByText('Sig. Strikes')).toBeDefined();
    expect(within(dialog).getByText('42/78')).toBeDefined();
    expect(within(dialog).getByText('31/66')).toBeDefined();
    expect(within(dialog).getByText('Total Strikes')).toBeDefined();
    expect(within(dialog).getByText('Takedowns')).toBeDefined();
    expect(within(dialog).getByText('3/5')).toBeDefined();
    expect(within(dialog).getByText('Control Time')).toBeDefined();
    expect(within(dialog).getByText('4:12')).toBeDefined();
    expect(within(dialog).getByText('Sig. Strikes by Target')).toBeDefined();
    expect(within(dialog).getByText('Head')).toBeDefined();
    expect(within(dialog).getByText('Body')).toBeDefined();
    expect(within(dialog).getByText('Leg')).toBeDefined();
    expect(within(dialog).getByText('Sig. Strikes by Position')).toBeDefined();
    expect(within(dialog).getByText('Distance')).toBeDefined();
    expect(within(dialog).getByText('Clinch')).toBeDefined();
    expect(within(dialog).getByText('Ground')).toBeDefined();
  });
});
