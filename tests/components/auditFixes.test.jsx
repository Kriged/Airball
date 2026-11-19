// @vitest-environment jsdom
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react';
import { describe, expect, it, afterEach, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import ErrorBoundary from '../../src/components/ErrorBoundary';
import NotFound from '../../src/pages/NotFound';
import UFCStats from '../../src/pages/ufc/UFCStats';
import UFCHistory from '../../src/pages/ufc/UFCHistory';
import { SportProvider } from '../../src/context/SportContext';
import { TimezoneProvider } from '../../src/context/TimezoneContext';

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function CrashComponent({ shouldCrash }) {
  if (shouldCrash) {
    throw new Error('Boom from test component');
  }
  return <div>Healthy Content</div>;
}

describe('ErrorBoundary & NotFound (BUG-19)', () => {
  it('catches uncaught render errors and recovers on Try Again', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { rerender } = render(
      <MemoryRouter>
        <ErrorBoundary resetKey="/test">
          <CrashComponent shouldCrash={true} />
        </ErrorBoundary>
      </MemoryRouter>
    );

    expect(screen.getByText('Something went wrong')).toBeDefined();
    expect(screen.getByText('Boom from test component')).toBeDefined();

    rerender(
      <MemoryRouter>
        <ErrorBoundary resetKey="/other">
          <CrashComponent shouldCrash={false} />
        </ErrorBoundary>
      </MemoryRouter>
    );
    expect(screen.getByText('Healthy Content')).toBeDefined();
    consoleSpy.mockRestore();
  });

  it('renders NotFound page with navigation links', () => {
    render(
      <MemoryRouter>
        <NotFound />
      </MemoryRouter>
    );
    expect(screen.getByText('404')).toBeDefined();
    expect(screen.getByText('Page Not Found')).toBeDefined();
    expect(screen.getByText('NBA Match Center')).toBeDefined();
    expect(screen.getByText('NFL Match Center')).toBeDefined();
    expect(screen.getByText('UFC Fight Center')).toBeDefined();
  });
});

describe('UFCStats loading state on metric change (BUG-18)', () => {
  it('shows loading feedback when switching stat categories and resolves new leaders', async () => {
    let resolveSub;
    globalThis.fetch = vi.fn((url) => {
      if (url.includes('overview')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ total_fighters: 2990, total_events: 213, total_fights: 2275, champions: 12 }),
        });
      }
      if (url.includes('stat=sub_avg')) {
        return new Promise((resolve) => {
          resolveSub = () => resolve({
            ok: true,
            json: async () => ({
              stat: 'sub_avg',
              leaders: [{ rank: 1, id: 'oliveira', name: 'Charles Oliveira', value: 2.8, record: '34-10', division: 'Lightweight' }],
            }),
          });
        });
      }
      return Promise.resolve({
        ok: true,
        json: async () => ({
          stat: 'slpm',
          leaders: [{ rank: 1, id: 'holloway', name: 'Max Holloway', value: 7.17, record: '26-7', division: 'Featherweight' }],
        }),
      });
    });

    render(
      <MemoryRouter initialEntries={['/ufc/stats']}>
        <SportProvider>
          <UFCStats />
        </SportProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Max Holloway')).toBeDefined();
    });

    // Switch to Submissions / 15m — loading indicator must appear immediately
    fireEvent.click(screen.getByText('Submissions / 15m'));
    expect(screen.getByText(/Compiling UFC leaderboards/i)).toBeDefined();

    await act(async () => {
      resolveSub();
    });

    await waitFor(() => {
      expect(screen.getByText('Charles Oliveira')).toBeDefined();
    });
  });
});

describe('UFCHistory search debounce (BUG-15)', () => {
  it('debounces fight archive searches by 300ms', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn((url) => {
      if (url.includes('/api/ufc/history')) {
        return Promise.resolve({ ok: true, json: async () => [{ year: '2026', events: 2, titleFights: 1, highlight: 'UFC 310' }] });
      }
      if (url.includes('/api/ufc/events')) {
        return Promise.resolve({ ok: true, json: async () => ({ data: [] }) });
      }
      return Promise.resolve({ ok: true, json: async () => ({ data: [] }) });
    });
    globalThis.fetch = fetchMock;

    render(
      <MemoryRouter initialEntries={['/ufc/history']}>
        <SportProvider>
          <TimezoneProvider>
            <UFCHistory />
          </TimezoneProvider>
        </SportProvider>
      </MemoryRouter>
    );

    await act(async () => {
      await Promise.resolve();
    });

    // Switch to fights search tab
    fireEvent.click(screen.getByText(/Search All Historical Fights/i));
    await act(async () => {
      vi.advanceTimersByTime(10);
      await Promise.resolve();
    });

    const initialFightCalls = fetchMock.mock.calls.filter(([u]) => u.includes('/api/ufc/fights')).length;

    const input = screen.getByPlaceholderText(/Search across 2,275 historical fights/i);
    fireEvent.change(input, { target: { value: 'M' } });
    fireEvent.change(input, { target: { value: 'Mc' } });
    fireEvent.change(input, { target: { value: 'McGregor' } });

    // Before 300ms elapses, no new search fetch should fire
    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    const midCalls = fetchMock.mock.calls.filter(([u]) => u.includes('/api/ufc/fights')).length;
    expect(midCalls).toBe(initialFightCalls);

    // After 300ms elapses, only 1 debounced fetch for 'McGregor' fires
    await act(async () => {
      vi.advanceTimersByTime(150);
      await Promise.resolve();
    });
    const searchCalls = fetchMock.mock.calls.filter(([u]) => u.includes('search=McGregor'));
    expect(searchCalls.length).toBe(1);
  });
});
