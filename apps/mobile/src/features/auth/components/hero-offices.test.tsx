import type { OfficeSummary } from '@citizenrun/shared';
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { renderWithProviders } from '@/test/render';

import type { BandTile } from './auth-layout';
import { HeroOffices } from './hero-offices';

vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));
vi.mock('@/ui/fonts', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useFontsReady: () => true,
}));

const TILE: BandTile = { kind: 'plate', width: 110, height: 180 };
const OFFICES = [1, 2, 3].map((n) =>
  fixtureOfficeSummary({ id: `office-${String(n)}`, title: `Fixture Office ${String(n)}` }),
);
/** The kinds of office the drawings are of. */
const DRAWN = ['School board', 'City council', 'Sheriff'];

const drawn = (): number => DRAWN.flatMap((name) => screen.queryAllByText(name)).length;
const offices = (): number => screen.queryAllByRole('img').length;

describe('HeroOffices', () => {
  it('has drawings in all three places while the offices are on their way, and the offices over them', async () => {
    const page = renderWithProviders(<HeroOffices offices={null} tile={TILE} />);
    expect([drawn(), offices()]).toEqual([3, 0]);
    const first = screen.getByText('School board');
    page.rerender(<HeroOffices offices={OFFICES} tile={TILE} />);
    expect([drawn(), offices()]).toEqual([3, 3]);
    // What stood there stays where it was under them.
    expect(screen.getByText('School board')).toBe(first);
    const over = screen.getByText('Fixture Office 1');
    expect(first.compareDocumentPosition(over) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // They go once the offices cover them, and the offices stay the same pictures.
    await waitFor(() => {
      expect([drawn(), offices()]).toEqual([0, 3]);
    });
    expect(screen.getByText('Fixture Office 1')).toBe(over);
  });

  it('keeps the drawings as they are when no office came', () => {
    const page = renderWithProviders(<HeroOffices offices={null} tile={TILE} />);
    page.rerender(<HeroOffices offices={[]} tile={TILE} />);
    expect([drawn(), offices()]).toEqual([3, 0]);
  });

  it('says the place whole, else its state, and cuts no word of either', () => {
    const at = (id: string, name: string, state: string): OfficeSummary => {
      const office = fixtureOfficeSummary({ id, title: `Fixture Office ${id}`, state });
      return { ...office, jurisdiction: { ...office.jurisdiction, kind: 'city', name, state } };
    };
    const places = [
      at('a', 'Alder', 'WI'),
      at('b', 'Fixture Howards Grove', 'WI'),
      at('c', 'District of Columbia', 'DC'),
    ];
    renderWithProviders(<HeroOffices offices={places} tile={TILE} />);
    for (const words of ['Alder, WI', 'Wisconsin', 'DC']) {
      expect(screen.getByText(words), words).toBeTruthy();
    }
    expect(document.body.textContent).not.toContain('…');
  });

  it('ends a title too long for its two lines after a whole word', () => {
    const title = 'Howards Grove village Board of Trustees';
    const offices = [
      fixtureOfficeSummary({ id: 'long', title }),
      fixtureOfficeSummary({ id: 'short', title: 'Sheriff of Alder' }),
    ];
    renderWithProviders(<HeroOffices offices={offices} tile={TILE} />);
    const cut = screen.getByText(/^Howards/).textContent;
    expect(cut.endsWith('…')).toBe(true);
    const lines = cut.slice(0, -1).split('\n');
    expect(lines).toHaveLength(2);
    expect(`${title} `.startsWith(`${lines.join(' ')} `)).toBe(true);
    expect(screen.getByText('Sheriff of Alder')).toBeTruthy();
  });

  it('draws the offices alone where they are there from the start', () => {
    renderWithProviders(<HeroOffices offices={OFFICES} tile={TILE} />);
    expect([drawn(), offices()]).toEqual([0, 3]);
  });
});
