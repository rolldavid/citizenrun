import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';

import { RaceOutside } from './race-outside';
import type { RaceOutsideProps } from './race-outside';
import { GROUND, PREVIEW, STATES } from './race-outside.fixtures';

// react-native-svg names its CommonJS build as `main`. The test resolver picks that build, and it
// loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

const ALL: Readonly<Record<string, RaceOutsideProps>> = STATES;

/** Draws one state in place of whatever was drawn before, and gives back its root. */
function draw(props: RaceOutsideProps, textScale = 1): HTMLElement {
  cleanup();
  renderWithProviders(<RaceOutside {...props} />, { textScale });
  return screen.getByTestId(props.testID);
}

describe('RaceOutside', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    for (const theme of ['light', 'dark'] as const) {
      for (const textScale of [1, 1.3, 2]) {
        for (const [state, props] of Object.entries(ALL)) {
          cleanup();
          renderWithProviders(<RaceOutside {...props} />, { theme, textScale });
          const root = screen.getByTestId(props.testID);
          expect(root.textContent, state).not.toContain('{{');
          expect(root.textContent, state).not.toBe('');
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('lists everyone in the order given, with a page where there is one', () => {
    const root = draw(STATES.default);
    const rows = within(root).getAllByRole('listitem');
    expect(rows.map((row) => within(row).getByRole('heading', { level: 3 }).textContent)).toEqual(
      STATES.default.people.map((each) => each.name),
    );
    expect(
      rows.map((row) => within(row).queryByRole('link')?.getAttribute('href') ?? null),
    ).toEqual(STATES.default.people.map((each) => each.href));
    expect(rows[2]?.textContent).toContain('not known yet');
    expect(screen.queryByTestId(STATES.default.toggleTestID)).toBeNull();
  });

  it('a short list says what holds for the people it leaves out, until all are shown', () => {
    const root = draw(STATES.short);
    expect(within(root).getAllByRole('listitem')).toHaveLength(1);
    for (const line of STATES.short.under) expect(root.textContent).toContain(line);
    fireEvent.click(screen.getByTestId(STATES.short.toggleTestID));
    expect(within(root).getAllByRole('listitem')).toHaveLength(3);
    for (const line of STATES.short.under) expect(root.textContent).not.toContain(line);
    expect(root.textContent).toContain(STATES.short.unnamed);
  });

  it('a race nothing is known of is one line, and the way to the places that are covered', () => {
    const root = draw(STATES.notKnown);
    expect(root.textContent).toBe(
      'Outside spendingOutside spending in this race is not known yet.Where campaign money is covered',
    );
    // A page of the app: it opens in place, not in a new tab.
    const link = screen.getByTestId(STATES.notKnown.coverageLink.testID);
    expect(link.getAttribute('href')).toBe('/how-we-count#places');
    expect(link.getAttribute('target')).toBeNull();
    expect(within(root).queryByRole('list')).toBeNull();
  });
});
