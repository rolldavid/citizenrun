import { cleanup, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';

import { OutsideTotals } from './outside-totals';
import type { OutsideTotalsProps } from './outside-totals';
import { GROUND, PREVIEW, STATES } from './outside-totals.fixtures';

// react-native-svg names its CommonJS build as `main`. The test resolver picks that build, and it
// loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

const ALL: Readonly<Record<string, OutsideTotalsProps>> = STATES;

/** Draws one state in place of whatever was drawn before, and gives back its root. */
function draw(props: OutsideTotalsProps, textScale = 1): HTMLElement {
  cleanup();
  renderWithProviders(<OutsideTotals {...props} />, { textScale });
  return screen.getByTestId(props.testID);
}

describe('OutsideTotals', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    for (const theme of ['light', 'dark'] as const) {
      for (const textScale of [1, 1.3, 2]) {
        for (const [state, props] of Object.entries(ALL)) {
          cleanup();
          renderWithProviders(<OutsideTotals {...props} />, { theme, textScale });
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

  it('reads each side as its whole sentence, for before against, and adds nothing', () => {
    const root = draw(STATES.everyKind);
    const said = within(root)
      .getAllByRole('img')
      .map((node) => node.getAttribute('aria-label'));
    expect(said).toEqual(
      STATES.everyKind.kinds.flatMap((kind) => kind.sides.map((side) => side.said)),
    );
    expect(root.textContent).toContain('it is not part of the money raised');
    // The sum and the difference of the two sides are nowhere.
    expect(root.textContent).not.toMatch(/2,224,700|262,300/u);
  });

  it('draws the two sides in one ink', () => {
    const root = draw(STATES.default);
    const inks = ['$1,243,500', '$981,200'].map(
      (amount) => within(root).getByText(amount).style.color,
    );
    expect(inks[0]).not.toBe('');
    expect(inks[0]).toBe(inks[1]);
  });

  it('a side with no amount on file has no place, and nothing says that none was spent', () => {
    for (const state of [STATES.oneSide, STATES.soFar]) {
      const root = draw(state);
      expect(within(root).queryByText('Against')).toBeNull();
      expect(root.textContent).not.toMatch(/\$0|not known|is listed/u);
    }
  });
});
