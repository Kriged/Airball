// @vitest-environment jsdom
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { describe, expect, it, afterEach, vi } from 'vitest';
import PlayerModal from '../../src/components/PlayerModal';
import { clearCache } from '../../src/utils/cache';

afterEach(() => {
  cleanup();
  clearCache();
  vi.restoreAllMocks();
});

describe('PlayerModal Component', () => {
  it('renders an NBA player with basketball metrics', () => {
    const nbaPlayer = {
      id: '123',
      name: 'LeBron James',
      team: 'Los Angeles Lakers',
      pos: 'SF',
      ppg: 25.4,
      rpg: 7.8,
      apg: 8.2,
      min: '35:20',
      rating: 8.9,
      pm: 12,
      pie: 17.5,
      fgm: 10,
      fga: 18,
    };

    render(<PlayerModal player={nbaPlayer} teamName="Lakers" sport="nba" onClose={() => {}} />);

    expect(screen.getByText('LeBron James')).toBeDefined();
    expect(screen.getByText('Impact Rating')).toBeDefined();
    expect(screen.getByText('8.9')).toBeDefined();
    expect(screen.getByText('+12')).toBeDefined();
    expect(screen.getByText('PIE Efficiency')).toBeDefined();
    expect(screen.getByText('17.5%')).toBeDefined();
    expect(screen.getByText('On-Court Active')).toBeDefined();
  });

  it('renders an NFL player with football stats (BUG-09 fix verification)', () => {
    const nflPlayer = {
      id: '456',
      name: 'Patrick Mahomes',
      team: 'Kansas City Chiefs',
      pos: 'QB',
      group: 'Offense',
      passingYards: 4183,
      rushingYards: 389,
      receivingYards: 0,
      touchdowns: 27,
      age: 29,
      experience: 8,
    };

    render(<PlayerModal player={nflPlayer} teamName="Kansas City Chiefs" sport="nfl" onClose={() => {}} />);

    expect(screen.getByText('Patrick Mahomes')).toBeDefined();
    expect(screen.getByText('Pass Yards')).toBeDefined();
    expect(screen.getByText('4,183')).toBeDefined();
    expect(screen.getByText('Rush Yards')).toBeDefined();
    expect(screen.getByText('389')).toBeDefined();
    expect(screen.getByText('Rec Yards')).toBeDefined();
    expect(screen.getByText('NFL Active')).toBeDefined();
    expect(screen.queryByText('Impact Rating')).toBeNull();
    expect(screen.queryByText('On-Court Active')).toBeNull();
  });

  it('returns null when player is not provided', () => {
    const { container } = render(<PlayerModal player={null} onClose={() => {}} />);
    expect(container.firstChild).toBeNull();
  });

  it('fetches and displays scrollable full football match stats with filter and search', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        gameId: 'espn-epl-401879202',
        playerId: 'espn-p-308524',
        teamId: '362',
        status: 'FINAL',
        played: true,
        totalStats: 4,
        nonZeroCount: 3,
        summary: {
          goals: 1,
          assists: 2,
          xG: 0.42,
          keyPasses: 3,
          shots: 4,
          minutes: 88,
          yellowCards: 1,
          redCards: 0,
        },
        categories: [
          {
            key: 'offensive',
            label: 'Offensive',
            nonZeroCount: 2,
            totalCount: 3,
            stats: [
              { name: 'totalGoals', label: 'Total Goals', displayValue: '1', value: 1, isNonZero: true },
              { name: 'expectedGoals', label: 'Expected Goals', displayValue: '0.42', value: 0.42, isNonZero: true },
              { name: 'freeKickGoals', label: 'Free Kick Goals', displayValue: '0', value: 0, isNonZero: false },
            ],
          },
          {
            key: 'defensive',
            label: 'Defensive',
            nonZeroCount: 1,
            totalCount: 1,
            stats: [
              { name: 'effectiveTackles', label: 'Tackles Won', displayValue: '2', value: 2, isNonZero: true },
            ],
          },
        ],
      }),
    });

    const footballPlayer = {
      id: 'espn-p-308524',
      team_id: '362',
      name: 'Test Midfielder',
      number: '8',
      pos: 'MID',
      rating: 7.8,
    };

    const { container } = render(
      <PlayerModal
        player={footballPlayer}
        teamName="Chelsea"
        sport="football"
        gameId="espn-epl-401879202"
        matchStatus="FINAL"
        onClose={() => {}}
      />
    );

    expect(container.querySelector('.player-modal-content--football')).not.toBeNull();
    expect(container.querySelector('.player-modal-body')).not.toBeNull();

    await waitFor(() => {
      expect(screen.getByText('Active (3)')).toBeDefined();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/football/games/espn-epl-401879202/players/espn-p-308524/stats?team_id=362',
      expect.any(Object),
    );
    expect(screen.getAllByText('0.42').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('88\'')).toBeDefined();
    expect(screen.getByText('Tackles Won')).toBeDefined();
    expect(screen.queryByText('Free Kick Goals')).toBeNull();

    // Switching to All reveals zero-value fields
    fireEvent.click(screen.getByText('All (4)'));
    expect(screen.getByText('Free Kick Goals')).toBeDefined();

    // Searching filters stats cleanly
    fireEvent.change(screen.getByLabelText('Filter player match stats'), { target: { value: 'tackle' } });
    expect(screen.getByText('Tackles Won')).toBeDefined();
    expect(screen.queryByText('Expected Goals')).toBeNull();
  });

  it('skips player stats fetch for upcoming football matches', () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    render(
      <PlayerModal
        player={{ id: 'espn-p-308524', team_id: '362', name: 'Test Forward', pos: 'FWD' }}
        teamName="Chelsea"
        sport="football"
        gameId="espn-epl-401878737"
        matchStatus="UPCOMING"
        onClose={() => {}}
      />
    );

    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByText(/Match has not started yet/i)).toBeDefined();
  });
});
