// @vitest-environment jsdom
import { useEffect } from 'react';
import { render, screen, fireEvent, cleanup, act, within } from '@testing-library/react';
import { describe, expect, it, afterEach, vi } from 'vitest';
import {
  RATING_TIERS,
  getRatingTier,
  formatRating,
  formatDelta,
  formatImpact,
  formatMinute,
  mergeRatingSnapshot,
  mergePlayerRating,
  mergeRosterRatings,
} from '../../src/features/ratings/ratingUtils.js';
import { useLiveRatings } from '../../src/features/ratings/useLiveRatings.js';
import { RatingBadge } from '../../src/features/ratings/RatingBadge.jsx';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function jsonResponse(payload, ok = true, status = 200) {
  return Promise.resolve({
    ok,
    status,
    json: async () => payload,
  });
}

async function flushMicrotasksAndTimers(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  await act(async () => {
    await Promise.resolve();
  });
}

describe('ratingUtils', () => {
  describe('getRatingTier', () => {
    it('maps all 5 numeric tiers accurately at exact boundary thresholds', () => {
      expect(getRatingTier(8.5)).toEqual(RATING_TIERS.elite);
      expect(getRatingTier(10.0)).toEqual(RATING_TIERS.elite);

      expect(getRatingTier(8.4)).toEqual(RATING_TIERS.strong);
      expect(getRatingTier(7.0)).toEqual(RATING_TIERS.strong);

      expect(getRatingTier(6.9)).toEqual(RATING_TIERS.solid);
      expect(getRatingTier(6.0)).toEqual(RATING_TIERS.solid);

      expect(getRatingTier(5.9)).toEqual(RATING_TIERS.below);
      expect(getRatingTier(5.0)).toEqual(RATING_TIERS.below);

      expect(getRatingTier(4.9)).toEqual(RATING_TIERS.poor);
      expect(getRatingTier(1.0)).toEqual(RATING_TIERS.poor);
    });

    it('aligns tier rounding with displayed 1-decimal digit (8.49 -> 8.5 elite)', () => {
      expect(formatRating(8.49)).toBe('8.5');
      expect(getRatingTier(8.49)).toEqual(RATING_TIERS.elite);

      expect(formatRating(6.95)).toBe('7.0');
      expect(getRatingTier(6.95)).toEqual(RATING_TIERS.strong);

      expect(formatRating(5.96)).toBe('6.0');
      expect(getRatingTier(5.96)).toEqual(RATING_TIERS.solid);

      expect(formatRating(4.95)).toBe('5.0');
      expect(getRatingTier(4.95)).toEqual(RATING_TIERS.below);
    });

    it('returns inactive tier when hasParticipated is false or rating is null/non-numeric', () => {
      expect(getRatingTier(8.9, false)).toEqual(RATING_TIERS.inactive);
      expect(getRatingTier(6.0, false)).toEqual(RATING_TIERS.inactive);
      expect(getRatingTier(null)).toEqual(RATING_TIERS.inactive);
      expect(getRatingTier(undefined)).toEqual(RATING_TIERS.inactive);
      expect(getRatingTier('')).toEqual(RATING_TIERS.inactive);
      expect(getRatingTier(Number.NaN)).toEqual(RATING_TIERS.inactive);
    });
  });

  describe('formatRating, formatDelta, formatImpact, and formatMinute', () => {
    it('formats ratings to 1 decimal place, clamps to [1.0, 10.0], and shows em-dash when inactive', () => {
      expect(formatRating(8.9)).toBe('8.9');
      expect(formatRating(8.49)).toBe('8.5');
      expect(formatRating(12.4)).toBe('10.0');
      expect(formatRating(0.2)).toBe('1.0');
      expect(formatRating(6.0, false)).toBe('—');
      expect(formatRating(null)).toBe('—');
      expect(formatRating(undefined)).toBe('—');
    });

    it('formats signed deltas and returns null when zero or absent', () => {
      expect(formatDelta(0.2)).toBe('+0.2');
      expect(formatDelta(-0.3)).toBe('-0.3');
      expect(formatDelta(0)).toBeNull();
      expect(formatDelta(0.04)).toBeNull();
      expect(formatDelta(-0.04)).toBeNull();
      expect(formatDelta(null)).toBeNull();
      expect(formatDelta(undefined)).toBeNull();
    });

    it('formats signed event impacts to 2 decimal places', () => {
      expect(formatImpact(0.284)).toBe('+0.28');
      expect(formatImpact(-0.05)).toBe('-0.05');
      expect(formatImpact(0)).toBe('0.00');
      expect(formatImpact(null)).toBeNull();
      expect(formatImpact(undefined)).toBeNull();
    });

    it('formats integer and fractional elapsed match minutes including nfl and ufc', () => {
      expect(formatMinute(24)).toBe("24'");
      expect(formatMinute(67.5, 'football')).toBe("67.5'");
      expect(formatMinute(12.34, 'basketball')).toBe("12.3'");
      expect(formatMinute(14, 'nfl')).toBe("14'");
      expect(formatMinute(58.5, 'nfl')).toBe("58.5'");
      expect(formatMinute(3.5, 'ufc')).toBe("3.5'");
      expect(formatMinute(15, 'ufc')).toBe("15'");
      expect(formatMinute(-5)).toBe("0'");
      expect(formatMinute(null)).toBe('');
      expect(formatMinute(undefined)).toBe('');
    });
  });

  describe('mergeRatingSnapshot, mergePlayerRating, and mergeRosterRatings', () => {
    it('shallow-merges RATING_SNAPSHOT/RATING_UPDATE payloads without mutating inputs', () => {
      const prevMap = {
        p1: {
          player_id: 'p1',
          rating: 7.4,
          breakdown: { positive: [{ minute: 10, label: '3PT', impact: 0.25 }], negative: [] },
        },
        p2: {
          player_id: 'p2',
          rating: 6.2,
          breakdown: { positive: [], negative: [] },
        },
      };
      const payload = {
        type: 'RATING_UPDATE',
        players: {
          p1: { rating: 8.1, delta: 0.7 },
          p3: { rating: 6.8 },
        },
      };

      const merged = mergeRatingSnapshot(prevMap, payload);

      expect(merged).not.toBe(prevMap);
      expect(prevMap.p1.rating).toBe(7.4);
      expect(merged.p1).toEqual({
        player_id: 'p1',
        rating: 8.1,
        delta: 0.7,
        breakdown: { positive: [{ minute: 10, label: '3PT', impact: 0.25 }], negative: [] },
      });
      expect(merged.p2).toEqual(prevMap.p2);
      expect(merged.p3).toEqual({
        player_id: 'p3',
        rating: 6.8,
        breakdown: { positive: [], negative: [] },
      });
      expect(mergeRatingSnapshot(prevMap, null)).toEqual(prevMap);
    });

    it('merges live CIR rating onto a boxscore player and falls back when no live entry exists', () => {
      const boxPlayer = {
        id: '2544',
        name: 'LeBron James',
        pts: 28,
        rating: 7.5,
        ratingDelta: 0.1,
      };
      const liveRatings = {
        2544: {
          rating: 8.9,
          delta: 0.4,
          z_score: 2.15,
          is_provisional: false,
          has_participated: true,
          minutes_played: 34.5,
          is_on_pitch: true,
          breakdown: {
            positive: [{ minute: 32, label: 'And-One Layup', impact: 0.34 }],
            negative: [],
          },
        },
      };

      const merged = mergePlayerRating(boxPlayer, liveRatings);
      expect(merged.rating).toBe(8.9);
      expect(merged.delta).toBe(0.4);
      expect(merged.z_score).toBe(2.15);
      expect(merged.zScore).toBe(2.15);
      expect(merged.is_provisional).toBe(false);
      expect(merged.has_participated).toBe(true);
      expect(merged.minutes_played).toBe(34.5);
      expect(merged.is_on_pitch).toBe(true);
      expect(merged.breakdown.positive).toHaveLength(1);

      const fallback = mergePlayerRating({ id: '999', name: 'Bench', rating: 6.0, ratingDelta: -0.2 }, liveRatings);
      expect(fallback.delta).toBe(-0.2);
      expect(mergePlayerRating(null, liveRatings)).toBeNull();
    });

    it('prioritizes player.cirRating over NFL passer rating when merging', () => {
      const nflQb = {
        id: 'qb-1',
        name: 'Patrick Mahomes',
        rating: '112.4',
        cirRating: 8.7,
        ratingDelta: 0.3,
      };

      const noLive = mergePlayerRating(nflQb, {});
      expect(noLive.rating).toBe(8.7);
      expect(noLive.delta).toBe(0.3);

      const livePartial = mergePlayerRating(nflQb, { 'qb-1': { delta: 0.4 } });
      expect(livePartial.rating).toBe(8.7);
      expect(livePartial.delta).toBe(0.4);

      const liveFull = mergePlayerRating(nflQb, { 'qb-1': { rating: 9.2, delta: 0.5 } });
      expect(liveFull.rating).toBe(9.2);
      expect(liveFull.delta).toBe(0.5);
    });

    it('merges live CIR ratings onto an entire roster array and handles non-array input', () => {
      const roster = [
        { id: '1', name: 'Starter A', rating: 6.5 },
        { id: '2', name: 'Bench B', rating: 6.0 },
      ];
      const liveRatings = {
        1: { rating: 8.6, delta: 0.5, has_participated: true },
        2: { rating: 6.0, has_participated: false },
      };

      const mergedRoster = mergeRosterRatings(roster, liveRatings);
      expect(mergedRoster).toHaveLength(2);
      expect(mergedRoster[0].rating).toBe(8.6);
      expect(mergedRoster[0].delta).toBe(0.5);
      expect(mergedRoster[1].has_participated).toBe(false);

      expect(mergeRosterRatings(null, liveRatings)).toEqual([]);
      expect(mergeRosterRatings(undefined, liveRatings)).toEqual([]);
    });
  });
});

describe('RatingBadge and RatingTooltip', () => {
  it('renders an unused bench player (has_participated: false, rating: 6.0) as em-dash with .cir-tier-inactive', () => {
    const { container } = render(
      <RatingBadge
        playerName="Jaxson Hayes"
        ratingData={{ rating: 6.0, has_participated: false, delta: 0.3 }}
      />,
    );

    const badge = screen.getByRole('button', { name: /Jaxson Hayes rating —, Did not participate/i });
    expect(badge.className).toContain('cir-tier-inactive');
    expect(badge.textContent).toBe('—');
    expect(container.querySelector('.cir-delta-tick')).toBeNull();

    fireEvent.click(badge);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Jaxson Hayes — Rating Breakdown')).toBeDefined();
    expect(within(dialog).getByText('No active minutes or match events logged yet.')).toBeDefined();
  });

  it('renders .cir-badge--provisional and provisional note inside tooltip when is_provisional is true', () => {
    render(
      <RatingBadge
        playerName="Dalton Knecht"
        ratingData={{
          rating: 7.3,
          has_participated: true,
          is_provisional: true,
          minutes_played: 4.5,
        }}
      />,
    );

    const badge = screen.getByRole('button', { name: /Dalton Knecht rating 7.3/i });
    expect(badge.className).toContain('cir-badge--provisional');

    fireEvent.click(badge);
    const dialog = screen.getByRole('dialog');
    const note = within(dialog).getByRole('note');
    expect(note.textContent).toContain('Provisional rating — small sample size of minutes played.');
  });

  it('renders pulse classes and direction ticks on non-zero lastDelta or standalone delta', () => {
    const { rerender, container } = render(
      <RatingBadge playerName="Player Up" rating={8.7} lastDelta={0.3} />,
    );

    let badge = screen.getByRole('button');
    expect(badge.className).toContain('cir-badge--pulse-up');
    expect(container.querySelector('.cir-tick-up').textContent).toBe('▲');

    rerender(<RatingBadge playerName="Player Down" rating={5.4} lastDelta={-0.2} />);
    badge = screen.getByRole('button');
    expect(badge.className).toContain('cir-badge--pulse-down');
    expect(container.querySelector('.cir-tick-down').textContent).toBe('▼');

    // Standalone delta without lastDelta prop also pulses and shows tick
    rerender(<RatingBadge playerName="Standalone Delta" rating={7.8} delta={0.4} />);
    badge = screen.getByRole('button');
    expect(badge.className).toContain('cir-badge--pulse-up');
    expect(container.querySelector('.cir-tick-up').textContent).toBe('▲');

    // Expired pulse (lastDelta: null) clears pulse class while retaining delta tick
    rerender(<RatingBadge playerName="Expired Pulse" rating={7.8} delta={0.4} lastDelta={null} />);
    badge = screen.getByRole('button');
    expect(badge.className).not.toContain('cir-badge--pulse-up');
    expect(badge.className).not.toContain('cir-badge--pulse-down');
    expect(container.querySelector('.cir-tick-up').textContent).toBe('▲');
  });

  it('opens RatingTooltip on desktop hover, formats "an 8.9" vs "a 9.1", shows signed breakdown impacts, and closes on Escape and outside click', () => {
    vi.useFakeTimers();

    const lebronBreakdown = {
      positive: [
        { minute: 24, label: 'Step-back 3PT', impact: 0.28 },
        { minute: 38.5, label: 'Assist to Corner', impact: 0.16 },
      ],
      negative: [
        { minute: 31, label: 'Bad Pass Turnover', impact: -0.14 },
      ],
    };

    const { rerender } = render(
      <div>
        <div data-testid="outside-area">Outside Area</div>
        <RatingBadge
          playerName="LeBron James"
          sport="nba"
          ratingData={{
            rating: 8.9,
            delta: 0.3,
            z_score: 2.1,
            minutes_played: 36,
            has_participated: true,
            breakdown: lebronBreakdown,
          }}
        />
      </div>,
    );

    const badge = screen.getByRole('button', { name: /LeBron James rating 8.9/i });
    expect(screen.queryByRole('dialog')).toBeNull();

    // Desktop hover opens dialog
    fireEvent.mouseEnter(badge);
    let dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Why is LeBron James an 8.9?')).toBeDefined();
    expect(within(dialog).getByText('Positive Impact')).toBeDefined();
    expect(within(dialog).getByText("24'")).toBeDefined();
    expect(within(dialog).getByText('Step-back 3PT')).toBeDefined();
    expect(within(dialog).getByText('+0.28')).toBeDefined();
    expect(within(dialog).getByText("38.5'")).toBeDefined();
    expect(within(dialog).getByText('+0.16')).toBeDefined();
    expect(within(dialog).getByText('Negative Impact')).toBeDefined();
    expect(within(dialog).getByText("31'")).toBeDefined();
    expect(within(dialog).getByText('Bad Pass Turnover')).toBeDefined();
    expect(within(dialog).getByText('-0.14')).toBeDefined();

    // Escape closes dialog
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();

    // Mobile touch/tap opens dialog and outside mousedown closes it
    fireEvent.touchStart(badge);
    fireEvent.click(badge);
    dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Why is LeBron James an 8.9?')).toBeDefined();

    // Clicking inside tooltip does not close it
    fireEvent.mouseDown(dialog);
    expect(screen.getByRole('dialog')).toBeDefined();

    // Outside click closes it
    fireEvent.mouseDown(screen.getByTestId('outside-area'));
    expect(screen.queryByRole('dialog')).toBeNull();

    // Verify "a 9.1" grammar for Nikola Jokic
    rerender(
      <div>
        <div data-testid="outside-area">Outside Area</div>
        <RatingBadge
          playerName="Nikola Jokic"
          sport="nba"
          ratingData={{
            rating: 9.1,
            has_participated: true,
            breakdown: { positive: [], negative: [] },
          }}
        />
      </div>,
    );

    const jokicBadge = screen.getByRole('button', { name: /Nikola Jokic rating 9.1/i });
    fireEvent.click(jokicBadge);
    dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Why is Nikola Jokic a 9.1?')).toBeDefined();
    expect(within(dialog).getByText('No major impact events logged yet')).toBeDefined();
  });

  it('calls stopPropagation when RatingBadge is clicked inside a clickable parent row', () => {
    const onRowClick = vi.fn();

    render(
      <div data-testid="player-row" role="button" tabIndex={0} onClick={onRowClick}>
        <span>Stephen Curry</span>
        <RatingBadge
          playerName="Stephen Curry"
          ratingData={{
            rating: 8.6,
            has_participated: true,
            breakdown: { positive: [{ minute: 19, label: 'Deep 3PT', impact: 0.31 }], negative: [] },
          }}
        />
      </div>,
    );

    const badge = screen.getByRole('button', { name: /Stephen Curry rating 8.6/i });
    fireEvent.click(badge);

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Why is Stephen Curry an 8.6?')).toBeDefined();
    expect(onRowClick).not.toHaveBeenCalled();

    // Clicking inside tooltip and its close button must also not propagate to parent row
    fireEvent.click(dialog);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close rating breakdown' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onRowClick).not.toHaveBeenCalled();
  });
});

function LiveRatingsHarness({ matchId, options, stateRef }) {
  const state = useLiveRatings(matchId, options);
  useEffect(() => {
    if (stateRef) {
      stateRef.current = state;
    }
  }, [state, stateRef]);

  return (
    <div>
      <span data-testid="loading">{String(state.loading)}</span>
      <span data-testid="error">{state.error ? state.error.message : ''}</span>
      <span data-testid="meta">{JSON.stringify(state.matchMeta)}</span>
      <span data-testid="ratings">{JSON.stringify(state.ratings)}</span>
      <span data-testid="deltas">{JSON.stringify(state.lastDeltas)}</span>
    </div>
  );
}

describe('useLiveRatings', () => {
  it('hydrates from GET /api/matches/401/ratings?sport=nba on mount', async () => {
    vi.useFakeTimers();

    const snapshotPayload = {
      type: 'RATING_SNAPSHOT',
      match_id: '401',
      clock_minute: 28,
      leverage: 1.35,
      players: {
        2544: {
          player_id: '2544',
          rating: 8.6,
          has_participated: true,
          is_provisional: false,
          minutes_played: 26,
          breakdown: { positive: [{ minute: 18, label: 'Dunk', impact: 0.22 }], negative: [] },
        },
      },
    };

    const fetchMock = vi.fn(() => jsonResponse(snapshotPayload));
    globalThis.fetch = fetchMock;

    const stateRef = { current: null };
    render(<LiveRatingsHarness matchId={401} options={{ sport: 'nba' }} stateRef={stateRef} />);

    expect(screen.getByTestId('loading').textContent).toBe('true');

    await flushMicrotasksAndTimers(0);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/matches/401/ratings?sport=nba');
    expect(fetchMock.mock.calls[0][1]).toEqual(
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );

    expect(screen.getByTestId('loading').textContent).toBe('false');
    expect(screen.getByTestId('error').textContent).toBe('');
    expect(stateRef.current.ratings['2544'].rating).toBe(8.6);
    expect(stateRef.current.matchMeta).toEqual({
      match_id: '401',
      clock_minute: 28,
      leverage: 1.35,
      type: 'RATING_SNAPSHOT',
    });
    expect(stateRef.current.lastDeltas).toEqual({});
  });

  it('merges applyDelta RATING_UPDATE payload and clears 3-second lastDeltas pulse automatically after 3000ms', async () => {
    vi.useFakeTimers();

    globalThis.fetch = vi.fn(() =>
      jsonResponse({
        type: 'RATING_SNAPSHOT',
        match_id: '401',
        clock_minute: 20,
        players: {
          2544: { player_id: '2544', rating: 7.4, has_participated: true },
        },
      }),
    );

    const stateRef = { current: null };
    render(<LiveRatingsHarness matchId={401} options={{ sport: 'nba' }} stateRef={stateRef} />);

    await flushMicrotasksAndTimers(0);
    expect(stateRef.current.ratings['2544'].rating).toBe(7.4);
    expect(stateRef.current.lastDeltas).toEqual({});

    act(() => {
      stateRef.current.applyDelta({
        type: 'RATING_UPDATE',
        match_id: '401',
        clock_minute: 24,
        players: {
          2544: {
            rating: 7.9,
            delta: 0.5,
            has_participated: true,
            breakdown: {
              positive: [{ minute: 24, label: '3PT', impact: 0.31 }],
              negative: [],
            },
          },
        },
      });
    });

    expect(stateRef.current.ratings['2544'].rating).toBe(7.9);
    expect(stateRef.current.ratings['2544'].breakdown.positive[0].label).toBe('3PT');
    expect(stateRef.current.matchMeta.clock_minute).toBe(24);
    expect(stateRef.current.matchMeta.type).toBe('RATING_UPDATE');
    expect(stateRef.current.lastDeltas).toEqual({ 2544: 0.5 });

    // Still pulsing just before 3000ms
    await flushMicrotasksAndTimers(2999);
    expect(stateRef.current.lastDeltas).toEqual({ 2544: 0.5 });

    // Cleared at 3000ms while rating stays updated
    await flushMicrotasksAndTimers(1);
    expect(stateRef.current.lastDeltas).toEqual({});
    expect(stateRef.current.ratings['2544'].rating).toBe(7.9);
  });

  it('polls on pollIntervalMs when isLive is true and detects rating changes between snapshot polls', async () => {
    vi.useFakeTimers();

    let pollCount = 0;
    const fetchMock = vi.fn(() => {
      pollCount += 1;
      if (pollCount === 1) {
        return jsonResponse({
          type: 'RATING_SNAPSHOT',
          match_id: '401',
          clock_minute: 12,
          players: {
            2544: { player_id: '2544', rating: 7.2, has_participated: true },
            203076: { player_id: '203076', rating: 6.8, has_participated: true },
          },
        });
      }
      return jsonResponse({
        type: 'RATING_SNAPSHOT',
        match_id: '401',
        clock_minute: 15,
        players: {
          2544: { player_id: '2544', rating: 7.9, has_participated: true },
          203076: { player_id: '203076', rating: 6.5, has_participated: true },
        },
      });
    });
    globalThis.fetch = fetchMock;

    const stateRef = { current: null };
    render(
      <LiveRatingsHarness
        matchId={401}
        options={{ sport: 'nba', isLive: true, pollIntervalMs: 5000 }}
        stateRef={stateRef}
      />,
    );

    // Initial hydration
    await flushMicrotasksAndTimers(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(stateRef.current.ratings['2544'].rating).toBe(7.2);
    expect(stateRef.current.lastDeltas).toEqual({});

    // Advance 5000ms to trigger first live poll
    await flushMicrotasksAndTimers(5000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(stateRef.current.ratings['2544'].rating).toBe(7.9);
    expect(stateRef.current.ratings['203076'].rating).toBe(6.5);
    expect(stateRef.current.matchMeta.clock_minute).toBe(15);

    // Snapshot poll diff detected automatically for both players
    expect(stateRef.current.lastDeltas).toEqual({
      2544: 0.7,
      203076: -0.3,
    });

    // Pulses expire after 3000ms
    await flushMicrotasksAndTimers(3000);
    expect(stateRef.current.lastDeltas).toEqual({});
  });
});
