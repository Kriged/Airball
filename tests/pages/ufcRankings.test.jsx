// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { describe, expect, it, afterEach, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import UFCRankings from '../../src/pages/ufc/UFCRankings';
import { SportProvider } from '../../src/context/SportContext';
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

function renderRankings() {
  return render(
    <MemoryRouter initialEntries={['/ufc/rankings']}>
      <SportProvider>
        <UFCRankings />
      </SportProvider>
    </MemoryRouter>
  );
}

const MOCK_RANKINGS = {
  _meta: {
    source: 'ufc.com',
    sourceUrl: 'https://www.ufc.com/rankings',
    lastUpdated: '2026-12-10T12:00:00Z',
    men: {
      p4pKey: "Men's Pound for Pound",
      weightClasses: [
        { key: 'Flyweight', label: 'Flyweight', weightLimit: '125 lbs' },
        { key: 'Bantamweight', label: 'Bantamweight', weightLimit: '135 lbs' },
        { key: 'Featherweight', label: 'Featherweight', weightLimit: '145 lbs' },
        { key: 'Lightweight', label: 'Lightweight', weightLimit: '155 lbs' },
        { key: 'Welterweight', label: 'Welterweight', weightLimit: '170 lbs' },
        { key: 'Middleweight', label: 'Middleweight', weightLimit: '185 lbs' },
        { key: 'Light Heavyweight', label: 'Light Heavyweight', weightLimit: '205 lbs' },
        { key: 'Heavyweight', label: 'Heavyweight', weightLimit: '265 lbs' },
      ],
    },
    women: {
      p4pKey: "Women's Pound for Pound",
      weightClasses: [
        { key: "Women's Strawweight", label: 'Strawweight', weightLimit: '115 lbs' },
        { key: "Women's Flyweight", label: 'Flyweight', weightLimit: '125 lbs' },
        { key: "Women's Bantamweight", label: 'Bantamweight', weightLimit: '135 lbs' },
      ],
    },
  },
  "Men's Pound for Pound": [
    {
      rank: 1,
      name: 'Islam Makhachev',
      fighterId: '3332412',
      record: '27-1-0',
      nickname: 'Makhachev',
      stance: 'Southpaw',
      height: '5\' 10"',
      reach: '70"',
      isChampion: true,
      photoUrl: 'https://example.com/islam.png',
      trend: '0',
    },
    {
      rank: 2,
      name: 'Ilia Topuria',
      fighterId: '4350812',
      record: '16-0-0',
      isChampion: false,
      trend: '+1',
    },
    {
      rank: 3,
      name: 'Jon Jones',
      fighterId: '2335639',
      record: '28-1-0',
      isChampion: false,
      trend: '-2',
    },
  ],
  Lightweight: [
    {
      rank: 0,
      name: 'Islam Makhachev',
      fighterId: '3332412',
      record: '27-1-0',
      stance: 'Southpaw',
      height: '5\' 10"',
      reach: '70"',
      isChampion: true,
      photoUrl: 'https://example.com/islam.png',
      trend: '',
    },
    {
      rank: 1,
      name: 'Arman Tsarukyan',
      fighterId: '4422546',
      record: '22-3-0',
      isChampion: false,
      trend: '+1',
    },
    {
      rank: 2,
      name: 'Charles Oliveira',
      fighterId: '2504169',
      record: '35-10-0',
      isChampion: false,
      trend: '-2',
    },
    {
      rank: 3,
      name: 'Paddy Pimblett',
      fighterId: '4688513',
      record: '22-3-0',
      isChampion: false,
      trend: 'NR',
    },
  ],
  Bantamweight: [
    {
      rank: 0,
      name: 'Merab Dvalishvili',
      fighterId: '4294503',
      record: '19-4-0',
      stance: 'Orthodox',
      isChampion: true,
      photoUrl: 'https://example.com/merab.png',
      trend: '',
    },
    {
      rank: 1,
      name: 'Umar Nurmagomedov',
      fighterId: '4685000',
      record: '18-1-0',
      isChampion: false,
      trend: '+1',
    },
  ],
  Welterweight: [
    {
      rank: 0,
      name: 'Belal Muhammad',
      fighterId: '3942029',
      record: '24-3-0',
      stance: 'Orthodox',
      height: '5\' 11"',
      reach: '72"',
      isChampion: true,
      photoUrl: 'https://example.com/belal.png',
      trend: '',
    },
    {
      rank: 1,
      name: 'Shavkat Rakhmonov',
      fighterId: '4695123',
      record: '19-0-0',
      isChampion: false,
      trend: 'NR',
    },
  ],
  "Women's Pound for Pound": [
    {
      rank: 1,
      name: 'Valentina Shevchenko',
      fighterId: '3090244',
      record: '24-4-1',
      nickname: 'Bullet',
      stance: 'Southpaw',
      isChampion: true,
      photoUrl: 'https://example.com/valentina.png',
      trend: '+1',
    },
    {
      rank: 2,
      name: 'Zhang Weili',
      fighterId: '4350763',
      record: '26-3-0',
      isChampion: false,
      trend: '-1',
    },
  ],
  "Women's Strawweight": [
    {
      rank: 0,
      name: 'Zhang Weili',
      fighterId: '4350763',
      record: '26-3-0',
      nickname: 'Magnum',
      stance: 'Switch',
      isChampion: true,
      photoUrl: 'https://example.com/weili.png',
      trend: '',
    },
    {
      rank: 1,
      name: 'Tatiana Suarez',
      fighterId: '3949975',
      record: '10-1-0',
      isChampion: false,
      trend: '0',
    },
  ],
  "Women's Flyweight": [
    {
      rank: 0,
      name: 'Valentina Shevchenko',
      fighterId: '3090244',
      record: '24-4-1',
      isChampion: true,
      photoUrl: 'https://example.com/valentina.png',
    },
  ],
  "Women's Bantamweight": [
    {
      rank: 0,
      name: 'Julianna Pena',
      fighterId: '3029354',
      record: '12-5-0',
      isChampion: true,
      photoUrl: 'https://example.com/pena.png',
    },
  ],
};

describe('UFCRankings page', () => {
  it('renders Men P4P and Men Weight Class halves on initial load', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      if (String(url).includes('/api/ufc/rankings')) {
        return jsonResponse(MOCK_RANKINGS);
      }
      return jsonResponse({});
    });

    renderRankings();

    await waitFor(() => {
      expect(screen.getByText("Men's Pound-for-Pound")).toBeInTheDocument();
    });

    expect(screen.getByText('Source: ufc.com')).toBeInTheDocument();
    expect(screen.getByText('#1 P4P')).toBeInTheDocument();

    const p4pSection = screen.getByRole('region', { name: "Men's Pound-for-Pound Rankings" });
    expect(within(p4pSection).getByText('Islam Makhachev')).toBeInTheDocument();
    expect(within(p4pSection).getByText('Ilia Topuria')).toBeInTheDocument();
    expect(within(p4pSection).getByText('Jon Jones')).toBeInTheDocument();
    const p4pCompareLink = within(p4pSection).getByRole('link', { name: 'Compare' });
    expect(p4pCompareLink.getAttribute('href')).toBe('/ufc/compare?f1=3332412');

    const weightSection = screen.getByRole('region', { name: 'Weight Class Rankings' });
    expect(within(weightSection).getByText('Lightweight • 155 lbs')).toBeInTheDocument();
    expect(within(weightSection).getByText('CHAMPION')).toBeInTheDocument();
    expect(within(weightSection).getByText('Arman Tsarukyan')).toBeInTheDocument();
    expect(within(weightSection).getByText('Charles Oliveira')).toBeInTheDocument();
    expect(within(weightSection).getByText('Paddy Pimblett')).toBeInTheDocument();

    const compareChamp = within(weightSection).getByRole('link', { name: 'Compare Champ' });
    expect(compareChamp.getAttribute('href')).toBe('/ufc/compare?f1=3332412');
    const compareContender = within(weightSection).getByRole('link', {
      name: 'Compare Arman Tsarukyan vs champion',
    });
    expect(compareContender.getAttribute('href')).toBe('/ufc/compare?f1=3332412&f2=4422546');
  });

  it("toggles between Men's and Women's updating P4P and weight-class buttons", async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => jsonResponse(MOCK_RANKINGS));

    renderRankings();

    await waitFor(() => {
      expect(screen.getByText("Men's Pound-for-Pound")).toBeInTheDocument();
    });

    const genderGroup = screen.getByRole('group', { name: 'Division gender' });
    fireEvent.click(within(genderGroup).getByRole('button', { name: "Women's" }));

    expect(screen.getByText("Women's Pound-for-Pound")).toBeInTheDocument();
    const p4pSection = screen.getByRole('region', { name: "Women's Pound-for-Pound Rankings" });
    expect(within(p4pSection).getByText('Valentina Shevchenko')).toBeInTheDocument();
    expect(within(p4pSection).getByText('Zhang Weili')).toBeInTheDocument();

    const weightGroup = screen.getByRole('group', { name: 'Weight classes' });
    expect(within(weightGroup).getByRole('button', { name: 'Strawweight' })).toBeInTheDocument();
    expect(within(weightGroup).getByRole('button', { name: 'Flyweight' })).toBeInTheDocument();
    expect(within(weightGroup).getByRole('button', { name: 'Bantamweight' })).toBeInTheDocument();
    expect(within(weightGroup).queryByRole('button', { name: 'Heavyweight' })).toBeNull();

    const weightSection = screen.getByRole('region', { name: 'Weight Class Rankings' });
    expect(within(weightSection).getByText("Women's Strawweight • 115 lbs")).toBeInTheDocument();
    expect(within(weightSection).getByText('Zhang Weili')).toBeInTheDocument();
    expect(within(weightSection).getByText('Tatiana Suarez')).toBeInTheDocument();

    fireEvent.click(within(genderGroup).getByRole('button', { name: "Men's" }));
    expect(screen.getByText("Men's Pound-for-Pound")).toBeInTheDocument();
  });

  it('switches displayed champion and contenders when clicking weight-class buttons', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => jsonResponse(MOCK_RANKINGS));

    renderRankings();

    await waitFor(() => {
      expect(screen.getByText('Lightweight • 155 lbs')).toBeInTheDocument();
    });

    const weightGroup = screen.getByRole('group', { name: 'Weight classes' });
    const weightSection = screen.getByRole('region', { name: 'Weight Class Rankings' });

    fireEvent.click(within(weightGroup).getByRole('button', { name: 'Bantamweight' }));
    expect(within(weightSection).getByText('Bantamweight • 135 lbs')).toBeInTheDocument();
    expect(within(weightSection).getByText('Merab Dvalishvili')).toBeInTheDocument();
    expect(within(weightSection).getByText('Umar Nurmagomedov')).toBeInTheDocument();

    fireEvent.click(within(weightGroup).getByRole('button', { name: 'Welterweight' }));
    expect(within(weightSection).getByText('Welterweight • 170 lbs')).toBeInTheDocument();
    expect(within(weightSection).getByText('Belal Muhammad')).toBeInTheDocument();
    expect(within(weightSection).getByText('Shavkat Rakhmonov')).toBeInTheDocument();
  });

  it('renders rank-change trend badges (+1, -2, NR)', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      if (String(url).includes('/api/ufc/rankings')) {
        return jsonResponse(MOCK_RANKINGS);
      }
      return jsonResponse({});
    });

    renderRankings();

    await waitFor(() => {
      expect(screen.getByText('Lightweight • 155 lbs')).toBeInTheDocument();
    });

    const weightSection = screen.getByRole('region', { name: 'Weight Class Rankings' });
    const upBadge = within(weightSection).getByText('▲ 1');
    const downBadge = within(weightSection).getByText('▼ 2');
    const nrBadge = within(weightSection).getByText('NR');

    expect(upBadge).toHaveClass('ufc-rankings-trend', 'is-up');
    expect(downBadge).toHaveClass('ufc-rankings-trend', 'is-down');
    expect(nrBadge).toHaveClass('ufc-rankings-trend', 'is-nr');
  });

  it('renders graceful empty state on empty API response', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => jsonResponse({}));

    renderRankings();

    await waitFor(() => {
      expect(
        screen.getByText(
          'UFC rankings data is currently unavailable. Rankings are updated after events.'
        )
      ).toBeInTheDocument();
    });
  });
});
