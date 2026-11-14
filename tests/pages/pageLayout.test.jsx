// @vitest-environment jsdom
import { render, screen, cleanup } from '@testing-library/react';
import { describe, expect, it, afterEach } from 'vitest';
import PageLayout from '../../src/components/PageLayout';
import { MemoryRouter } from 'react-router-dom';

afterEach(cleanup);

describe('PageLayout Component', () => {
  it('renders title, subtitle, and child content', () => {
    render(
      <MemoryRouter>
        <PageLayout title="Test Page" subtitle="Test Subtitle" icon="🏀">
          <div data-testid="page-child">Custom Page Content</div>
        </PageLayout>
      </MemoryRouter>
    );

    expect(screen.getByText('Test Page')).toBeDefined();
    expect(screen.getByText('Test Subtitle')).toBeDefined();
    expect(screen.getByTestId('page-child')).toBeDefined();
  });
});
