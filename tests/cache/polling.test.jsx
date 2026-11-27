// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useSportPolling } from '../../src/utils/polling';

afterEach(() => {
  cleanup();
});

function PollingProbe({ fetchFn, ...options }) {
  const { data } = useSportPolling(fetchFn, { sport: 'nba', ...options });
  return <div data-testid="poll-data">{JSON.stringify(data)}</div>;
}

describe('useSportPolling', () => {
  it('does not poll while the document is hidden', async () => {
    vi.useFakeTimers();
    const originalVisibility = document.visibilityState;
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    const fetchFn = vi.fn().mockResolvedValue([]);

    render(<PollingProbe fetchFn={fetchFn} />);
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
      vi.advanceTimersByTime(901_000);
    });

    expect(fetchFn).not.toHaveBeenCalled();
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: originalVisibility });
    vi.useRealTimers();
  });

  it('does not starve delayed live updates when delaySeconds exceeds the poll interval', async () => {
    vi.useFakeTimers();
    let pollCount = 0;
    const fetchFn = vi.fn(async () => {
      pollCount += 1;
      return [{ id: 'g1', status: 'LIVE', homeScore: 90 + pollCount }];
    });

    render(<PollingProbe fetchFn={fetchFn} isLive={true} delaySeconds={30} />);

    // Initial poll fires at 0ms and delivers immediately
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(screen.getByTestId('poll-data').textContent).toContain('"homeScore":91');

    // Second poll fires at 15s (delayed by 30s -> delivers at 45s)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    // Third poll fires at 30s (must NOT cancel the 15s poll's pending delivery!)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    // Advance to 45.1s -> second poll's delayed update should now be delivered
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_100);
    });
    expect(screen.getByTestId('poll-data').textContent).toContain('"homeScore":92');

    vi.useRealTimers();
  });
});
