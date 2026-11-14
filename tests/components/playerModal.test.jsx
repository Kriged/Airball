// @vitest-environment jsdom
import { render, screen, cleanup } from '@testing-library/react';
import { describe, expect, it, afterEach } from 'vitest';
import PlayerModal from '../../src/components/PlayerModal';

afterEach(cleanup);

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
});
