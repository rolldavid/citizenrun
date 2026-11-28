import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, radius, size, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { drawnShadow } from './__fixtures__/drawn-shadow';
import { FeaturedCard } from './featured-card';
import type { FeaturedCardProps } from './featured-card';
import { GROUND, PREVIEW, STATES } from './featured-card.fixtures';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// Nothing here loads an asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('no asset is loaded here');
  },
}));

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

type StateName = keyof typeof STATES;

const STATE_NAMES = ['deadline', 'featured', 'issue', 'long'] as const;

const ALL: Readonly<Record<StateName, FeaturedCardProps>> = STATES;

const COMPACT = [390, 844] as const;

/** Renders one card, in place of whatever was drawn before, and gives back its group. */
function draw(props: FeaturedCardProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  setViewport(...COMPACT);
  renderWithProviders(<FeaturedCard {...props} />, options);
  return screen.getByTestId(props.testID);
}

describe('FeaturedCard', () => {
  it('renders every state in both themes', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const props = ALL[state];
          const card = draw(props, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          // The card radius on the featured shadow; the surface inside cuts its gradient to it.
          expect(card.style.borderRadius, name).toBe(`${String(radius.card)}px`);
          expect(card.style.boxShadow, name).toBe(drawnShadow(theme, 'featured'));
          const surface = card.firstElementChild as HTMLElement;
          expect(surface.style.overflow, name).toBe('hidden');
          expect(surface.style.borderRadius, name).toBe(`${String(radius.card)}px`);
          // The pill, the office, one line, then the one button: in that order, in the colors
          // of a gradient surface, which are the same in both themes.
          const pill = within(card).getByText(props.pill.label);
          const title = within(card).getByText(props.title);
          const line = within(card).getByText(props.line);
          const action = within(card).getByTestId(props.action.testID);
          const order = [pill, title, line, action];
          for (const [index, part] of order.slice(0, -1).entries()) {
            expect(
              part.compareDocumentPosition(order[index + 1] as HTMLElement) &
                Node.DOCUMENT_POSITION_FOLLOWING,
              name,
            ).toBeTruthy();
          }
          expect(pill.style.color, name).toBe(written(color[theme].heroInk));
          expect(title.style.color, name).toBe(written(color[theme].onHero));
          expect(parseFloat(title.style.fontSize), name).toBeCloseTo(
            (typography.heading.style.fontSize ?? 0) * scale,
          );
          expect(line.style.color, name).toBe(written(color[theme].onHeroSecondary));
          // The button: the small white one of a gradient surface, with a chevron.
          const face = action.querySelector<HTMLElement>('[style*="min-height"]');
          expect(face?.style.backgroundColor, name).toBe(written(color[theme].onHero));
          expect(face?.style.minHeight, name).toBe(`${String(size.buttonSmall)}px`);
          expect(action.querySelector('path')?.getAttribute('d'), name).toBe('M9.500 5l7 7-7 7');
          expect(within(action).getByText(props.action.label).style.color, name).toBe(
            written(color[theme].heroInk),
          );
        }
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the four states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      const card = draw(props);
      // The card is a group and the button is its one target, a link where it has an address.
      expect(card.getAttribute('role'), state).toBe('group');
      const targets = card.querySelectorAll('a, button, [role="button"], [role="link"]');
      expect(targets, state).toHaveLength(1);
      const action = within(card).getByTestId(props.action.testID);
      expect(targets[0], state).toBe(action);
      expect(action.getAttribute('aria-label') ?? action.textContent, state).toBe(
        props.action.label,
      );
      if (props.action.href !== undefined) {
        expect(action.getAttribute('href'), state).toBe(props.action.href);
      }
    }
    const onPress = vi.fn();
    draw({ ...STATES.featured, action: { ...STATES.featured.action, onPress } });
    fireEvent.click(screen.getByTestId(STATES.featured.action.testID));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      draw(props);
      expect(screen.getByTestId(props.testID), state).toBeDefined();
      expect(screen.getByTestId(props.action.testID), state).toBeDefined();
    }
  });

  it('keeps the card padding and carries no canvas, photo or issue color on the gradient', () => {
    const card = draw(STATES.issue);
    const inside = within(card).getByText(STATES.issue.title).parentElement?.parentElement;
    expect(inside?.style.padding).toBe(`${String(space.cardPadding)}px`);
    expect(card.querySelector('img, canvas')).toBeNull();
    // An issue's color stands inside the white pill only, never on the gradient itself.
    const tile = [...card.querySelectorAll<HTMLElement>('[style*="background-color"]')].filter(
      (part) => part.style.borderRadius === '9999px' && part.style.width !== '',
    );
    for (const part of tile) {
      expect(part.closest('[style*="background-color: rgb(255, 255, 255)"]')).not.toBeNull();
    }
  });

  it('a button with nowhere to go is refused', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() =>
      draw({ ...STATES.featured, action: { label: 'See this seat', testID: 'probe.action' } }),
    ).toThrow(/needs an address or a press/);
    errors.mockRestore();
  });
});
