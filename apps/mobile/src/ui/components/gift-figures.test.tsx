import { cleanup, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';

import { GiftFigures } from './gift-figures';
import type { GiftFiguresProps } from './gift-figures';
import { GROUND, PREVIEW, STATES } from './gift-figures.fixtures';

// react-native-svg names its CommonJS build as `main`. The test resolver picks that build, and it
// loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

const ALL: Readonly<Record<string, GiftFiguresProps>> = STATES;

/** Draws one state in place of whatever was drawn before, and gives back its root. */
function draw(props: GiftFiguresProps, textScale = 1): HTMLElement {
  cleanup();
  renderWithProviders(<GiftFigures {...props} />, { textScale });
  return screen.getByTestId(props.testID);
}

describe('GiftFigures', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    for (const theme of ['light', 'dark'] as const) {
      for (const textScale of [1, 1.3, 2]) {
        for (const [state, props] of Object.entries(ALL)) {
          cleanup();
          renderWithProviders(<GiftFigures {...props} />, { theme, textScale });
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

  it('says the share as a sentence, and draws no bar where the share is not known', () => {
    const root = draw(STATES.default);
    expect(root.textContent).toContain(STATES.default.smallDonors.line);
    expect(within(root).getByText('$614,800')).toBeTruthy();
    // The share stands by its bar, never as the figure, and names what it is of.
    expect(within(root).getByText('25% of the money from individuals')).toBeTruthy();
    expect(within(root).queryByText('25%')).toBeNull();
    const bars = (from: HTMLElement): number =>
      from.querySelectorAll('[style*="width: 25%"], [style*="scaleX(0.25)"]').length;
    expect(bars(root)).toBeGreaterThan(0);
    expect(draw(STATES.amountOnly).textContent).toContain('$614,800');
    expect(bars(screen.getByTestId(STATES.amountOnly.testID))).toBe(0);
  });

  it('stands an empty bar on the quiet track, so that none does not look like all', () => {
    const track = (props: GiftFiguresProps): string | undefined =>
      [...draw(props).querySelectorAll<HTMLElement>('[aria-hidden="true"]')]
        .map((each) => each.style.backgroundColor)
        .find((color) => color !== '');
    const partial = track(STATES.default);
    const none = track(STATES.noSmallDonors);
    expect(partial).toBeDefined();
    expect(none).toBeDefined();
    expect(none).not.toBe(partial);
  });

  it('names each gift figure whole, and links the rule on naming donors', () => {
    const root = draw(STATES.default);
    expect(
      within(root)
        .getAllByRole('img')
        .map((node) => node.getAttribute('aria-label')),
    ).toEqual(['Itemized gifts: 9,480.', 'Average gift: $194.32.', 'Median gift: $100.']);
    const rule = within(root).getByRole('link');
    expect(rule.getAttribute('href')).toBe('https://www.fec.gov/regulations/104-8/');
    expect(rule.getAttribute('target')).toBe('_blank');
  });
});
