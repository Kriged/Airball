// @vitest-environment jsdom
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { describe, expect, it, afterEach, vi } from 'vitest';
import FootballLineups from '../../src/components/football/FootballLineups';
import { FootballTopPerformers } from '../../src/components/football/FootballSidebar';
import {
  layoutLineupOnPitch,
  normalizeFormationKey,
  inferFormation,
} from '../../src/components/football/footballFormation';
import { resolveMatchKitColors, getContrastTextColor } from '../../src/components/football/kitColors';

afterEach(() => {
  cleanup();
});

const SAMPLE_HOME_433 = [
  { id: 'h1', name: 'David Raya', number: 22, position: 'GK', detailedPosition: 'GK', rating: 7.4 },
  { id: 'h2', name: 'Jurrien Timber', number: 12, position: 'DEF', detailedPosition: 'LB', rating: 7.2 },
  { id: 'h3', name: 'Gabriel Magalhaes', number: 6, position: 'DEF', detailedPosition: 'CB', rating: 7.6 },
  { id: 'h4', name: 'William Saliba', number: 2, position: 'DEF', detailedPosition: 'CB', rating: 7.8 },
  { id: 'h5', name: 'Ben White', number: 4, position: 'DEF', detailedPosition: 'RB', rating: 7.1 },
  { id: 'h6', name: 'Declan Rice', number: 41, position: 'MID', detailedPosition: 'DM', rating: 8.1, assists: 1 },
  { id: 'h7', name: 'Martin Odegaard', number: 8, position: 'MID', detailedPosition: 'CM', rating: 8.4, goals: 1 },
  { id: 'h8', name: 'Mikel Merino', number: 23, position: 'MID', detailedPosition: 'CM', rating: 7.3 },
  { id: 'h9', name: 'Gabriel Martinelli', number: 11, position: 'FWD', detailedPosition: 'LW', rating: 7.5 },
  { id: 'h10', name: 'Kai Havertz', number: 29, position: 'FWD', detailedPosition: 'ST', rating: 7.7 },
  { id: 'h11', name: 'Bukayo Saka', number: 7, position: 'FWD', detailedPosition: 'RW', rating: 8.6, goals: 1 },
];

const SAMPLE_AWAY_442 = [
  { id: 'a1', name: 'Alisson Becker', number: 1, position: 'GK', detailedPosition: 'GK' },
  { id: 'a2', name: 'Andrew Robertson', number: 26, position: 'DEF', detailedPosition: 'LB' },
  { id: 'a3', name: 'Virgil van Dijk', number: 4, position: 'DEF', detailedPosition: 'CB' },
  { id: 'a4', name: 'Ibrahima Konate', number: 5, position: 'DEF', detailedPosition: 'CB' },
  { id: 'a5', name: 'Trent Alexander-Arnold', number: 66, position: 'DEF', detailedPosition: 'RB' },
  { id: 'a6', name: 'Luis Diaz', number: 7, position: 'MID', detailedPosition: 'LM' },
  { id: 'a7', name: 'Alexis Mac Allister', number: 10, position: 'MID', detailedPosition: 'CM' },
  { id: 'a8', name: 'Ryan Gravenberch', number: 38, position: 'MID', detailedPosition: 'CM' },
  { id: 'a9', name: 'Mohamed Salah', number: 11, position: 'MID', detailedPosition: 'RM' },
  { id: 'a10', name: 'Darwin Nunez', number: 9, position: 'FWD', detailedPosition: 'ST' },
  { id: 'a11', name: 'Diogo Jota', number: 20, position: 'FWD', detailedPosition: 'ST' },
];

describe('footballFormation', () => {
  it('normalizes formation keys and infers formation when missing', () => {
    expect(normalizeFormationKey('4-2-3-1')).toBe('4-2-3-1');
    expect(normalizeFormationKey(' 4 – 3 – 3 ')).toBe('4-3-3');
    expect(normalizeFormationKey('invalid')).toBe('');
    expect(inferFormation(SAMPLE_HOME_433)).toBe('4-3-3');
    expect(inferFormation(SAMPLE_AWAY_442)).toBe('4-4-2');
  });

  it('places 4-3-3 starters in accurate tactical positions', () => {
    const { formation, nodes } = layoutLineupOnPitch(SAMPLE_HOME_433, '4-3-3');
    expect(formation).toBe('4-3-3');
    expect(nodes).toHaveLength(11);

    const byName = Object.fromEntries(nodes.map((n) => [n.player.name, n]));
    expect(byName['David Raya'].posLabel).toBe('GK');
    expect(byName['David Raya'].y).toBe(88);
    expect(byName['Jurrien Timber'].posLabel).toBe('LB');
    expect(byName['Jurrien Timber'].x).toBeLessThan(byName['Ben White'].x);
    expect(byName['Gabriel Martinelli'].posLabel).toBe('LW');
    expect(byName['Bukayo Saka'].posLabel).toBe('RW');
    expect(byName['Kai Havertz'].posLabel).toBe('ST');
    expect(byName['Kai Havertz'].y).toBeLessThan(byName['Declan Rice'].y);
  });

  it('supports ESPN-style detailedPos with side suffixes using verified formationPlace ordering', () => {
    const espnStarters = [
      { id: '1', name: 'GK One', position: 'GK', detailedPos: 'G', formationPlace: '1' },
      { id: '2', name: 'RB One', position: 'DEF', detailedPos: 'RB', formationPlace: '2' },
      { id: '3', name: 'LB One', position: 'DEF', detailedPos: 'LB', formationPlace: '3' },
      { id: '4', name: 'DM Left', position: 'MID', detailedPos: 'LM', formationPlace: '4' },
      { id: '5', name: 'CB Right', position: 'DEF', detailedPos: 'CD-R', formationPlace: '5' },
      { id: '6', name: 'CB Left', position: 'DEF', detailedPos: 'CD-L', formationPlace: '6' },
      { id: '7', name: 'AM Right', position: 'MID', detailedPos: 'AM-R', formationPlace: '7' },
      { id: '8', name: 'DM Right', position: 'MID', detailedPos: 'RM', formationPlace: '8' },
      { id: '9', name: 'ST One', position: 'FWD', detailedPos: 'CF', formationPlace: '9' },
      { id: '10', name: 'AM Center', position: 'MID', detailedPos: 'AM-C', formationPlace: '10' },
      { id: '11', name: 'AM Left', position: 'MID', detailedPos: 'AM-L', formationPlace: '11' },
    ];
    const { formation, nodes } = layoutLineupOnPitch(espnStarters, '4-2-3-1');
    expect(formation).toBe('4-2-3-1');
    expect(nodes).toHaveLength(11);
    const byName = Object.fromEntries(nodes.map((n) => [n.player.name, n]));
    expect(byName['CB Left'].x).toBeLessThan(byName['CB Right'].x);
    expect(byName['DM Left'].x).toBeLessThan(byName['DM Right'].x);
    expect(byName['AM Left'].x).toBeLessThan(byName['AM Center'].x);
    expect(byName['AM Center'].x).toBeLessThan(byName['AM Right'].x);
    expect(byName['ST One'].y).toBe(16);
  });

  it('places real Manchester United 4-2-3-1 starters accurately using formationPlace (no CDM/winger swap)', () => {
    const manUtdStarters = [
      { id: '1', name: 'Senne Lammens', number: '1', position: 'GK', detailedPos: 'G', formationPlace: '1' },
      { id: '2', name: 'Noussair Mazraoui', number: '3', position: 'DEF', detailedPos: 'RB', formationPlace: '2' },
      { id: '3', name: 'Diogo Dalot', number: '2', position: 'DEF', detailedPos: 'LB', formationPlace: '3' },
      { id: '4', name: 'Andrey Santos', number: '17', position: 'MID', detailedPos: 'LM', formationPlace: '4' },
      { id: '5', name: 'Harry Maguire', number: '5', position: 'DEF', detailedPos: 'CD-R', formationPlace: '5' },
      { id: '6', name: 'Luke Shaw', number: '23', position: 'DEF', detailedPos: 'CD-L', formationPlace: '6' },
      { id: '7', name: 'Bryan Mbeumo', number: '19', position: 'MID', detailedPos: 'AM-R', formationPlace: '7' },
      { id: '8', name: 'Kobbie Mainoo', number: '37', position: 'MID', detailedPos: 'RM', formationPlace: '8' },
      { id: '9', name: 'Marcus Rashford', number: '9', position: 'FWD', detailedPos: 'F', formationPlace: '9' },
      { id: '10', name: 'Bruno Fernandes', number: '8', position: 'MID', detailedPos: 'AM', formationPlace: '10' },
      { id: '11', name: 'Mason Mount', number: '7', position: 'MID', detailedPos: 'AM-L', formationPlace: '11' },
    ];
    const { formation, nodes } = layoutLineupOnPitch(manUtdStarters, '4-2-3-1');
    expect(formation).toBe('4-2-3-1');
    const byName = Object.fromEntries(nodes.map((n) => [n.player.name, n]));

    // Double pivot sits behind the attacking midfield line
    expect(byName['Andrey Santos'].posLabel).toBe('CDM');
    expect(byName['Kobbie Mainoo'].posLabel).toBe('CDM');
    expect(byName['Andrey Santos'].y).toBeGreaterThan(byName['Mason Mount'].y);
    expect(byName['Kobbie Mainoo'].y).toBeGreaterThan(byName['Bryan Mbeumo'].y);

    // Attacking trio left-to-right
    expect(byName['Mason Mount'].posLabel).toBe('LW');
    expect(byName['Bruno Fernandes'].posLabel).toBe('CAM');
    expect(byName['Bryan Mbeumo'].posLabel).toBe('RW');
    expect(byName['Mason Mount'].x).toBeLessThan(byName['Bruno Fernandes'].x);
    expect(byName['Bruno Fernandes'].x).toBeLessThan(byName['Bryan Mbeumo'].x);

    // Back four left-to-right
    expect(byName['Diogo Dalot'].posLabel).toBe('LB');
    expect(byName['Luke Shaw'].x).toBeLessThan(byName['Harry Maguire'].x);
    expect(byName['Noussair Mazraoui'].posLabel).toBe('RB');
    expect(byName['Marcus Rashford'].posLabel).toBe('ST');
  });

  it('keeps AM-L/AM-R on the wings in 4-2-3-1 even without formationPlace', () => {
    const noFp = [
      { id: '1', name: 'Senne Lammens', position: 'GK', detailedPos: 'G' },
      { id: '2', name: 'Noussair Mazraoui', position: 'DEF', detailedPos: 'RB' },
      { id: '3', name: 'Diogo Dalot', position: 'DEF', detailedPos: 'LB' },
      { id: '4', name: 'Andrey Santos', position: 'MID', detailedPos: 'LM' },
      { id: '5', name: 'Harry Maguire', position: 'DEF', detailedPos: 'CD-R' },
      { id: '6', name: 'Luke Shaw', position: 'DEF', detailedPos: 'CD-L' },
      { id: '7', name: 'Bryan Mbeumo', position: 'MID', detailedPos: 'AM-R' },
      { id: '8', name: 'Kobbie Mainoo', position: 'MID', detailedPos: 'RM' },
      { id: '9', name: 'Marcus Rashford', position: 'FWD', detailedPos: 'F' },
      { id: '10', name: 'Bruno Fernandes', position: 'MID', detailedPos: 'AM' },
      { id: '11', name: 'Mason Mount', position: 'MID', detailedPos: 'AM-L' },
    ];
    const { nodes } = layoutLineupOnPitch(noFp, '4-2-3-1');
    const byName = Object.fromEntries(nodes.map((n) => [n.player.name, n]));
    expect(byName['Andrey Santos'].posLabel).toBe('CDM');
    expect(byName['Kobbie Mainoo'].posLabel).toBe('CDM');
    expect(byName['Mason Mount'].posLabel).toBe('LW');
    expect(byName['Bruno Fernandes'].posLabel).toBe('CAM');
    expect(byName['Bryan Mbeumo'].posLabel).toBe('RW');
  });

  it('supports API-Sports grid coordinates and arbitrary dynamic formations', () => {
    const gridStarters = [
      { id: 'g1', name: 'Keeper', position: 'GK', grid: '1:1' },
      { id: 'g2', name: 'Def A', position: 'DEF', grid: '2:1' },
      { id: 'g3', name: 'Def B', position: 'DEF', grid: '2:2' },
      { id: 'g4', name: 'Def C', position: 'DEF', grid: '2:3' },
      { id: 'g5', name: 'Mid A', position: 'MID', grid: '3:1' },
      { id: 'g6', name: 'Mid B', position: 'MID', grid: '3:2' },
      { id: 'g7', name: 'Fwd A', position: 'FWD', grid: '4:1' },
    ];
    const gridResult = layoutLineupOnPitch(gridStarters, '3-2-1');
    expect(gridResult.nodes).toHaveLength(7);
    const keeper = gridResult.nodes.find((n) => n.player.name === 'Keeper');
    const fwd = gridResult.nodes.find((n) => n.player.name === 'Fwd A');
    expect(keeper.y).toBe(88);
    expect(fwd.y).toBeLessThan(keeper.y);

    const dynamic = layoutLineupOnPitch(SAMPLE_AWAY_442, '3-1-4-2');
    expect(dynamic.formation).toBe('3-1-4-2');
    expect(dynamic.nodes).toHaveLength(11);
  });
});

describe('FootballLineups pitch view', () => {
  it('renders Starting XI on a football pitch with shortened names, switches Home/Away formations, and keeps bench below', () => {
    const onSelectPlayer = vi.fn();
    render(
      <FootballLineups
        game={{
          id: 'g-1',
          status: 'LIVE',
          home: 'Arsenal',
          homeAbbr: 'ARS',
          homeColor: '#EF0107',
          away: 'Liverpool',
          awayAbbr: 'LIV',
          awayColor: '#C8102E',
        }}
        lineups={{
          home: {
            formation: '4-3-3',
            starters: SAMPLE_HOME_433,
            bench: [{ id: 'hb1', name: 'Leandro Trossard', number: 19, position: 'FWD', rating: 6.9 }],
          },
          away: {
            formation: '4-4-2',
            starters: SAMPLE_AWAY_442,
            bench: [],
          },
        }}
        onSelectPlayer={onSelectPlayer}
      />,
    );

    const pitch = document.querySelector('.fb-lineup-pitch-wrap');
    expect(pitch).not.toBeNull();
    expect(pitch.getAttribute('data-formation')).toBe('4-3-3');
    expect(document.querySelectorAll('.fb-lineup-pitch-node')).toHaveLength(11);

    // Long names are shortened on the pitch
    expect(screen.getByText('W. Saliba')).toBeDefined();
    expect(screen.getByText('M. Odegaard')).toBeDefined();

    // Clicking a player node opens callback with full player + team
    fireEvent.click(screen.getByTitle(/Martin Odegaard/i));
    expect(onSelectPlayer).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'h7', name: 'Martin Odegaard' }),
      'Arsenal',
    );

    // Bench stays underneath as compact rows
    expect(screen.getByText('Bench (1)')).toBeDefined();
    expect(screen.getByText('Leandro Trossard')).toBeDefined();

    // Switching to Away shows Away's 4-4-2 formation on pitch
    fireEvent.click(screen.getByRole('tab', { name: /Liverpool/i }));
    const awayPitch = document.querySelector('.fb-lineup-pitch-wrap');
    expect(awayPitch.getAttribute('data-formation')).toBe('4-4-2');
    expect(document.querySelectorAll('.fb-lineup-pitch-node')).toHaveLength(11);
    expect(screen.getByText('V. Dijk')).toBeDefined();
  });

  it('renders future announced UPCOMING lineups on the pitch with Announced badge and no blank rating pills', () => {
    render(
      <FootballLineups
        game={{
          id: 'g-upcoming-1',
          status: 'UPCOMING',
          home: 'Liverpool',
          homeAbbr: 'LIV',
          homeColor: '#C8102E',
          away: 'Arsenal',
          awayAbbr: 'ARS',
          awayColor: '#EF0107',
        }}
        lineups={{
          home: { formation: '4-4-2', starters: SAMPLE_AWAY_442, bench: [] },
          away: { formation: '4-3-3', starters: SAMPLE_HOME_433, bench: [] },
        }}
      />,
    );

    expect(screen.getByText('Announced')).toBeDefined();
    const pitch = document.querySelector('.fb-lineup-pitch-wrap');
    expect(pitch).not.toBeNull();
    expect(document.querySelectorAll('.fb-lineup-pitch-node')).toHaveLength(11);
    // Announced lineup without ratings should not show blank rating badges on pitch
    expect(document.querySelectorAll('.fb-lineup-pitch-rating')).toHaveLength(0);
  });

  it('shows empty state when lineups have not been announced yet', () => {
    render(
      <FootballLineups
        game={{ id: 'g-empty', status: 'UPCOMING', home: 'Arsenal', away: 'Chelsea' }}
        lineups={{ home: { formation: '', starters: [], bench: [] }, away: { formation: '', starters: [], bench: [] } }}
      />,
    );
    expect(screen.getByText('Lineups Not Announced')).toBeDefined();
    expect(document.querySelector('.fb-lineup-pitch-wrap')).toBeNull();
  });

  it('displays bench substitution arrows, minutes, replaced player names, SUB badges, and starter sub-off pills', () => {
    render(
      <FootballLineups
        game={{
          id: 'espn-epl-401879204',
          status: 'FINAL',
          home: 'Manchester United',
          homeAbbr: 'MUN',
          homeColor: '#DA291C',
          away: 'Arsenal',
          awayAbbr: 'ARS',
          awayColor: '#EF0107',
          events: [
            {
              minute: 66,
              type: 'substitution',
              team: 'home',
              player: 'Youri Tielemans',
              playerId: 'b2',
              playerIn: 'Youri Tielemans',
              playerInId: 'b2',
              playerOut: 'Declan Rice',
              playerOutId: 'h6',
            },
          ],
        }}
        lineups={{
          home: {
            formation: '4-2-3-1',
            starters: SAMPLE_HOME_433.map((p) =>
              p.id === 'h7'
                ? { ...p, subbedOut: true, subMinute: "45'", subbedOutFor: { id: 'b1', name: 'Patrick Dorgu' } }
                : p,
            ),
            bench: [
              { id: 'b3', name: 'Amad Diallo', number: '16', position: 'SUB', detailedPos: 'SUB' },
              { id: 'b2', name: 'Youri Tielemans', number: '18', position: 'SUB', detailedPos: 'SUB' },
              {
                id: 'b1',
                name: 'Patrick Dorgu',
                number: '13',
                position: 'SUB',
                detailedPos: 'SUB',
                subbedIn: true,
                subMinute: "45'",
                subbedInFor: { id: 'h7', name: 'Martin Odegaard' },
              },
            ],
          },
          away: { formation: '4-2-3-1', starters: [], bench: [] },
        }}
      />,
    );

    // Bench header shows used substitution count
    expect(screen.getByText('2 Subs Used')).toBeDefined();

    // Used subs sorted first by minute (45' then 66'), unused last
    const benchRows = Array.from(document.querySelectorAll('.fb-lineup-bench-grid .fb-lineup-row'));
    expect(benchRows).toHaveLength(3);
    expect(benchRows[0].textContent).toContain('Patrick Dorgu');
    expect(benchRows[0].textContent).toContain("45'");
    expect(benchRows[0].textContent).toContain('for M. Odegaard');
    expect(benchRows[0].querySelector('.fb-sub-arrow-icon.is-in')).not.toBeNull();
    expect(benchRows[0].querySelector('.fb-pos-badge.pos-sub').textContent).toBe('SUB');

    expect(benchRows[1].textContent).toContain('Youri Tielemans');
    expect(benchRows[1].textContent).toContain("66'");
    expect(benchRows[1].textContent).toContain('for Declan Rice');
    expect(benchRows[1].querySelector('.fb-sub-arrow-icon.is-in')).not.toBeNull();

    expect(benchRows[2].textContent).toContain('Amad Diallo');
    expect(benchRows[2].textContent).toContain('Unused');

    // Starters substituted off display red arrow-down badges with minutes on the pitch
    const odegaardNode = screen.getByTitle(/Martin Odegaard.*Subbed off 45' for Patrick Dorgu/i);
    expect(odegaardNode.querySelector('.fb-lineup-pitch-sub-out').textContent).toContain("45'");
    expect(odegaardNode.querySelector('.fb-sub-arrow-icon.is-out')).not.toBeNull();

    const riceNode = screen.getByTitle(/Declan Rice.*Subbed off 66' for Youri Tielemans/i);
    expect(riceNode.querySelector('.fb-lineup-pitch-sub-out').textContent).toContain("66'");
    expect(riceNode.querySelector('.fb-sub-arrow-icon.is-out')).not.toBeNull();
  });
});

describe('FootballTopPerformers Chelsea vs Aston Villa accuracy', () => {
  it('places Alysson (8.9) at RW and Manzambi (7.7) at LW ahead of Kamara (6.1) and Lavia (5.1), and ignores unparticipated 6.0 bench entries', () => {
    const pool = [
      // Chelsea (4-2-3-1)
      { id: 'c1', name: 'Emiliano Martinez', position: 'GK', detailedPos: 'G', rating: 5.3, has_participated: true },
      { id: 'c2', name: 'Levi Colwill', position: 'DEF', detailedPos: 'CD-L', rating: 4.7, has_participated: true },
      { id: 'c3', name: 'Josh Acheampong', position: 'DEF', detailedPos: 'CD-R', rating: 5.1, has_participated: true },
      { id: 'c4', name: 'Pep Chavarria', position: 'DEF', detailedPos: 'LB', rating: 5.1, has_participated: true },
      { id: 'c5', name: 'Malo Gusto', position: 'DEF', detailedPos: 'RB', rating: 5.1, has_participated: true },
      { id: 'c6', name: 'Morgan Rogers', position: 'MID', detailedPos: 'AM', rating: 5.1, has_participated: true },
      { id: 'c7', name: 'Romeo Lavia', position: 'MID', detailedPos: 'LM', tacticalPos: 'CDM', rating: 5.1, has_participated: true },
      { id: 'c8', name: 'Moises Caicedo', position: 'MID', detailedPos: 'RM', tacticalPos: 'CDM', rating: 5.1, has_participated: true },
      { id: 'c9', name: 'Danny Welbeck', position: 'FWD', detailedPos: 'F', rating: 5.1, has_participated: true },
      { id: 'c10', name: 'Pedro Neto', position: 'MID', detailedPos: 'AM-L', tacticalPos: 'LW', rating: 5.1, has_participated: true },
      { id: 'c11', name: 'Estevao', position: 'MID', detailedPos: 'AM-R', tacticalPos: 'RW', rating: 5.1, has_participated: true },
      // Aston Villa (4-2-3-1)
      { id: 'v1', name: 'Zion Suzuki', position: 'GK', detailedPos: 'G', rating: 6.4, has_participated: true },
      { id: 'v2', name: 'Pau Torres', position: 'DEF', detailedPos: 'CD-L', rating: 6.2, has_participated: true },
      { id: 'v3', name: 'Taylor Harwood-Bellis', position: 'DEF', detailedPos: 'CD-R', rating: 6.2, has_participated: true },
      { id: 'v4', name: 'Ian Maatsen', position: 'DEF', detailedPos: 'LB', rating: 6.2, has_participated: true },
      { id: 'v5', name: 'Matty Cash', position: 'DEF', detailedPos: 'RB', rating: 6.2, has_participated: true },
      { id: 'v6', name: 'John McGinn', position: 'MID', detailedPos: 'AM', rating: 5.7, has_participated: true },
      { id: 'v7', name: 'Joao Gomes', position: 'MID', detailedPos: 'LM', tacticalPos: 'CDM', rating: 1.7, has_participated: true },
      { id: 'v8', name: 'Boubacar Kamara', position: 'MID', detailedPos: 'RM', tacticalPos: 'CDM', rating: 6.1, has_participated: true },
      { id: 'v9', name: 'Nicolas Jackson', position: 'FWD', detailedPos: 'F', rating: 6.0, has_participated: true },
      { id: 'v10', name: 'Johan Manzambi', position: 'MID', detailedPos: 'AM-L', tacticalPos: 'LW', rating: 7.7, assists: 2, has_participated: true },
      { id: 'v11', name: 'Alysson', position: 'MID', detailedPos: 'AM-R', tacticalPos: 'RW', rating: 8.9, goals: 2, has_participated: true },
      // Unparticipated bench entries with neutral 6.0 rating
      { id: 'vb1', name: 'Tyrone Mings', position: 'SUB', detailedPos: 'SUB', rating: 6.0, has_participated: false },
      { id: 'cb1', name: 'Wesley Fofana', position: 'SUB', detailedPos: 'SUB', rating: 6.0, has_participated: false },
    ];

    render(<FootballTopPerformers performers={pool} />);

    expect(screen.getByTitle('Alysson (RW)')).toBeDefined();
    expect(screen.getByTitle('Johan Manzambi (LW)')).toBeDefined();
    expect(screen.getByTitle('Nicolas Jackson (ST)')).toBeDefined();
    expect(screen.getByTitle('Zion Suzuki (GK)')).toBeDefined();
    expect(screen.getByTitle('Boubacar Kamara (CM)')).toBeDefined();

    // Kamara and Lavia must NOT steal RW / LW
    expect(screen.queryByTitle('Boubacar Kamara (RW)')).toBeNull();
    expect(screen.queryByTitle('Romeo Lavia (LW)')).toBeNull();

    // Unparticipated 6.0 bench players must NOT appear on the pitch
    expect(screen.queryByTitle(/Tyrone Mings/i)).toBeNull();
    expect(screen.queryByTitle(/Wesley Fofana/i)).toBeNull();
  });
});

describe('kitColors & FootballLineups match-worn kits', () => {
  it('prefers match-worn kit colors and resolves clashes via away alternate color', () => {
    const arsenalUtd = resolveMatchKitColors({
      homeColor: '#e20520',
      homeAltColor: '#003399',
      homeKitColor: '#ff0000',
      awayColor: '#da020e',
      awayAltColor: '#4169e1',
      awayKitColor: '#0b3ca8',
    });
    expect(arsenalUtd.home).toBe('#ff0000');
    expect(arsenalUtd.away).toBe('#0b3ca8');

    const brightonIpswich = resolveMatchKitColors({
      homeColor: '#0606fa',
      awayColor: '#0000fa',
      awayAltColor: '#f5f2dc',
    });
    expect(brightonIpswich.home).toBe('#0606fa');
    expect(brightonIpswich.away).toBe('#f5f2dc');
    expect(getContrastTextColor('#f5f2dc')).toBe('#111827');
    expect(getContrastTextColor('#0b3ca8')).toBe('#ffffff');
  });

  it('renders away players in their match-worn kit color instead of clashing club default', () => {
    render(
      <FootballLineups
        game={{
          id: 'espn-epl-401879204',
          status: 'FINAL',
          home: 'Arsenal',
          homeColor: '#e20520',
          homeKitColor: '#ff0000',
          away: 'Manchester United',
          awayColor: '#da020e',
          awayAltColor: '#4169e1',
          awayKitColor: '#0b3ca8',
        }}
        lineups={{
          home: { formation: '4-3-3', starters: SAMPLE_HOME_433, bench: [] },
          away: { formation: '4-4-2', starters: SAMPLE_AWAY_442, bench: [] },
        }}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: /Manchester United/i }));
    const outfieldAvatars = Array.from(document.querySelectorAll('.fb-lineup-pitch-avatar:not(.is-gk)'));
    expect(outfieldAvatars.length).toBe(10);
    // jsdom serializes hex to rgb()
    expect(outfieldAvatars[0].style.background).toBe('rgb(11, 60, 168)');
  });
});
