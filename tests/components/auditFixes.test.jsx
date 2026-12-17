// @vitest-environment jsdom
import { render, screen, cleanup } from '@testing-library/react';
import { describe, expect, it, afterEach, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import ErrorBoundary from '../../src/components/ErrorBoundary';
import NotFound from '../../src/pages/NotFound';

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
