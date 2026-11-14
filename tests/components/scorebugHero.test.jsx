// @vitest-environment jsdom
import { render, screen, cleanup } from '@testing-library/react';
import { describe, expect, it, afterEach } from 'vitest';
import ScorebugHero from '../../src/components/ScorebugHero';

afterEach(cleanup);

describe('ScorebugHero Component', () => {
  it('renders game matchup, clock, and scores', () => {
    const game = {
      id: 'g1',
      home: 'Boston Celtics',
      homeAbbr: 'BOS',
      homeScore: 108,
      away: 'Golden State Warriors',
      awayAbbr: 'GSW',
      awayScore: 104,
      status: 'LIVE',
      time: '2:45',
      quarter: 'Q4',
      homeLinescores: [28, 26, 27, 27],
      awayLinescores: [24, 28, 25, 27],
    };

    render(
      <ScorebugHero
        game={game}
        latestPlay={{ text: 'Tatum stepback 3PT jumper made', time: '2:45' }}
        scoreFlashing={false}
      />
    );

    expect(screen.getByText('Boston Celtics')).toBeDefined();
    expect(screen.getByText('Golden State Warriors')).toBeDefined();
    expect(screen.getAllByText('108').length).toBeGreaterThan(0);
    expect(screen.getAllByText('104').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Q4').length).toBeGreaterThan(0);
    expect(screen.getAllByText('2:45').length).toBeGreaterThan(0);
  });
});
