// @vitest-environment jsdom
import { render, screen, cleanup } from '@testing-library/react';
import { describe, expect, it, afterEach } from 'vitest';
import Footer from '../../src/components/Footer';
import { SportProvider } from '../../src/context/SportContext';
import { MemoryRouter } from 'react-router-dom';

afterEach(cleanup);

describe('Footer Component', () => {
  it('renders branding and architecture information', () => {
    render(
      <MemoryRouter>
        <SportProvider>
          <Footer />
        </SportProvider>
      </MemoryRouter>
    );
    expect(screen.getByText(/Airball/i)).toBeDefined();
    expect(screen.getByText(/Multi-Sport Low-Latency API/i)).toBeDefined();
  });
});
