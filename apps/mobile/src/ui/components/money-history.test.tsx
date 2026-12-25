import { createRef } from 'react';
import type { ViewInstance } from 'react-native';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';

import { MoneyHistory } from './money-history';
import type { MoneyHistoryProps } from './money-history';
import { GROUND, PREVIEW, STATES } from './money-history.fixtures';

// react-native-svg names its CommonJS build as `main`. The test resolver picks that build, and it
// loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

const ALL: Readonly<Record<string, MoneyHistoryProps>> = STATES;

/** Draws one state in place of whatever was drawn before, and gives back its root. */
function draw(props: MoneyHistoryProps, textScale = 1): HTMLElement {
  cleanup();
  renderWithProviders(<MoneyHistory {...props} />, { textScale });
  return screen.getByTestId(props.testID);
}

describe('MoneyHistory', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    for (const theme of ['light', 'dark'] as const) {
      for (const textScale of [1, 1.3, 2]) {
        for (const [state, props] of Object.entries(ALL)) {
          cleanup();
          renderWithProviders(<MoneyHistory {...props} />, { theme, textScale });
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

  it('keeps the order given and opens the rest with one button', () => {
    const root = draw(STATES.many);
    const headings = (): (string | undefined)[] =>
      within(root)
        .getAllByRole('listitem')
        .map(
          (row) => STATES.many.entries.find((each) => row.textContent.includes(each.heading))?.id,
        );
    expect(headings()).toEqual(['0', '1', '2', '3']);
    const toggle = screen.getByTestId(STATES.many.toggleTestID);
    expect(toggle.textContent).toBe('Show all 7 campaigns');
    fireEvent.click(toggle);
    expect(headings()).toEqual(['0', '1', '2', '3', '4', '5', '6']);
    expect(toggle.textContent).toBe('Show fewer');
  });

  it('says what is not known, and gives no amount to a period with no report', () => {
    const root = draw(STATES.notKnown);
    const [unknown, none] = within(root).getAllByRole('listitem');
    // The sentence says it once, with no tag beside it.
    expect(unknown?.textContent.match(/not known yet/giu)).toHaveLength(1);
    expect(none?.textContent).not.toContain('not known yet');
    expect(none?.textContent).not.toContain('$2');
    expect(none?.textContent).toContain('The campaign declared it would stay under $1,000.');
    expect(screen.queryByTestId(STATES.notKnown.toggleTestID)).toBeNull();
  });

  it('says whose money outside spending is, right over it', () => {
    const [first, second] = within(draw(STATES.default)).getAllByRole('listitem');
    const text = first?.textContent ?? '';
    const label = STATES.default.entries[0].outsideLabel;
    expect(text.indexOf(label)).toBeGreaterThan(text.indexOf('$4,123,456'));
    expect(text.indexOf(label)).toBeLessThan(text.indexOf('Independent spending'));
    expect(second?.textContent).not.toContain(label);
  });

  it('the period the page shows above is its heading, its amount and those words', () => {
    const [first] = within(draw(STATES.shownAbove)).getAllByRole('listitem');
    expect(first?.textContent).toMatch(/^2025-26 · Federal\s*\$2,876,109\s*Shown above$/u);
  });

  it('takes the focus as a whole, for a control that leads to it', () => {
    const frame = createRef<ViewInstance>();
    renderWithProviders(<MoneyHistory {...STATES.default} frame={frame} />);
    const root = screen.getByRole('region', { name: STATES.default.title });
    root.focus();
    expect(document.activeElement).toBe(root);
    expect(frame.current).toBe(root);
    // Without one it is no stop of its own.
    expect(draw(STATES.default).getAttribute('tabindex')).toBeNull();
  });
});
