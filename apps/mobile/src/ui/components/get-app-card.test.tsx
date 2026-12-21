import { cleanup, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { elevationStyle } from '@/ui/elevation';
import { color, radius, size, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { FIXTURE_CHROME_STRINGS } from './__fixtures__/feed-chrome';
import { GetAppCard } from './get-app-card';
import type { GetAppCardProps } from './get-app-card';
import { GROUND, PREVIEW, STATES } from './get-app-card.fixtures';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// The card draws no icon and loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('the card loads no asset');
  },
}));

type StateName = keyof typeof STATES;

const STATE_NAMES = ['card', 'longText'] as const;

const ALL: Readonly<Record<StateName, GetAppCardProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one card, in place of whatever was drawn before, and gives back its panel. */
function draw(props: GetAppCardProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<GetAppCard {...props} />, options);
  const panel = screen.getByText(props.text).parentElement;
  if (!(panel instanceof HTMLElement)) {
    throw new Error('no card was drawn');
  }
  return panel;
}

describe('GetAppCard', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const props = ALL[state];
          const panel = draw(props, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          // A raised surface with the card's corners and 16 inside, and no rule round it.
          expect(panel.style.backgroundColor, name).toBe(written(color[theme].surface));
          expect(panel.style.borderRadius, name).toBe(`${String(radius.card)}px`);
          expect(panel.style.paddingTop, name).toBe(`${String(space.x4)}px`);
          expect(panel.style.paddingLeft, name).toBe(`${String(space.x4)}px`);
          expect(panel.style.boxShadow, name).not.toBe('');
          expect(panel.style.borderWidth, name).toBe('');
          expect(panel.style.borderTopWidth, name).toBe('');
          // The line in the label role, never cut, then the button 12 under it.
          const line = screen.getByText(props.text);
          expect(line.style.fontFamily, name).toBe(typography.label.style.fontFamily);
          expect(line.style.color, name).toBe(written(color[theme].text));
          expect(line.style.webkitLineClamp, name).toBe('');
          expect(panel.style.rowGap, name).toBe(`${String(space.x3)}px`);
          expect(screen.getByTestId(props.testID).textContent, name).toBe(props.buttonLabel);
          // No fixed height: the card grows with its line.
          expect(panel.style.height, name).toBe('');
        }
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the two states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.get-app-card-${kebab(state)}`);
      expect(ALL[state].buttonLabel, state).toBe(FIXTURE_CHROME_STRINGS.getAppButton);
    }
    expect(STATES.card.text).toBe('Get deadline alerts on your phone.');
    expect(STATES.longText.text.length).toBeGreaterThan(STATES.card.text.length * 2);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('stands on the shadow of a card, from the elevation helper', () => {
    for (const theme of ['light', 'dark'] as const) {
      const panel = draw(STATES.card, { theme });
      const layers = elevationStyle(theme, 'card').boxShadow;
      expect(Array.isArray(layers) ? layers.length : 0, theme).toBeGreaterThan(0);
      expect(panel.style.boxShadow.split('px,').length, theme).toBe(
        Array.isArray(layers) ? layers.length : 0,
      );
    }
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      const panel = draw(props);
      // The panel claims no role: a reader meets its line, then its one button.
      expect(panel.getAttribute('role'), state).toBeNull();
      expect(panel.getAttribute('aria-label'), state).toBeNull();
      const button = screen.getByRole('button', { name: props.buttonLabel });
      expect(button.getAttribute('data-testid'), state).toBe(props.testID);
      expect(panel.textContent, state).toBe(`${props.text}${props.buttonLabel}`);
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      draw(props);
      expect(props.testID, state).toMatch(TEST_ID);
      const ids = [...document.querySelectorAll('[data-testid]')].map((part) =>
        part.getAttribute('data-testid'),
      );
      expect(ids, state).toEqual([props.testID]);
    }
  });

  it('respects reduced motion', () => {
    // The card arrives whole and stays still, with motion reduced or not.
    for (const reducedMotion of [true, false]) {
      for (const state of STATE_NAMES) {
        const panel = draw(ALL[state], { reducedMotion });
        for (const part of [panel, ...panel.querySelectorAll<HTMLElement>('*')]) {
          expect(AT_REST, state).toContain(part.style.transform);
          expect(part.style.animationName, state).toBe('');
          expect(part.style.opacity, state).toBe('');
        }
      }
    }
  });

  it('one secondary button calls onPress', () => {
    for (const theme of ['light', 'dark'] as const) {
      const onPress = vi.fn();
      draw({ ...STATES.card, onPress }, { theme });
      expect(screen.getAllByRole('button'), theme).toHaveLength(1);
      expect(screen.queryByRole('link'), theme).toBeNull();
      const button = screen.getByTestId(STATES.card.testID);
      // The small outline button: 36 high on the surface, with its words in the text color.
      const box = button.querySelector<HTMLElement>('[style*="min-height"]');
      expect(box?.style.minHeight, theme).toBe(`${String(size.buttonSmall)}px`);
      expect(box?.style.backgroundColor, theme).toBe(written(color[theme].surface));
      expect(screen.getByText(STATES.card.buttonLabel).style.color, theme).toBe(
        written(color[theme].text),
      );
      // As wide as its label, at the start of the card: never across it.
      expect(button.closest<HTMLElement>('[style*="align-self"]')?.style.alignSelf, theme).toBe(
        'flex-start',
      );
      fireEvent.click(button);
      expect(onPress, theme).toHaveBeenCalledTimes(1);
    }
  });

  it('has no heading', () => {
    for (const state of STATE_NAMES) {
      const panel = draw(ALL[state]);
      expect(screen.queryByRole('heading'), state).toBeNull();
      expect(panel.querySelector('[aria-level]'), state).toBeNull();
      // And no pattern drawn as decoration: the card holds no drawing at all.
      expect(panel.querySelector('svg'), state).toBeNull();
      expect(panel.querySelector('img'), state).toBeNull();
    }
  });
});
