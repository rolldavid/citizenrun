import { BRAND } from '@citizenrun/shared';
import { cleanup, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, issue, radius, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { Pill } from './pill';
import type { PillProps } from './pill';
import { GROUND, PREVIEW, STATES } from './pill.fixtures';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// A pill loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a pill loads no asset');
  },
}));

type StateName = keyof typeof STATES;

const STATE_NAMES = ['plain', 'issue', 'icon', 'unknownIssue', 'long'] as const;

const ALL: Readonly<Record<StateName, PillProps>> = STATES;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders one pill, in place of whatever was drawn before, and gives back its words and its box. */
function draw(
  props: PillProps,
  options: RenderWithProvidersOptions = {},
): { words: HTMLElement; box: HTMLElement } {
  cleanup();
  renderWithProviders(<Pill {...props} />, options);
  const words = screen.getByText(props.label);
  const box = words.parentElement?.parentElement;
  if (!(box instanceof HTMLElement)) {
    throw new Error('the pill draws no box');
  }
  return { words, box };
}

describe('Pill', () => {
  it('renders every state in both themes', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const { words, box } = draw(ALL[state], { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          // A white pill as wide as its words, in both themes.
          expect(box.style.alignSelf, name).toBe('flex-start');
          expect(box.style.backgroundColor, name).toBe(written(color[theme].onHero));
          expect(color[theme].onHero, name).toBe('#FFFFFF');
          expect(box.style.borderRadius, name).toBe(`${String(radius.full)}px`);
          expect(box.style.borderWidth, name).toBe('');
          expect(box.style.paddingTop, name).toBe(`${String(space.x1)}px`);
          expect(box.style.paddingRight, name).toBe(`${String(space.x3)}px`);
          // Never tilted.
          expect(box.style.transform, name).toBe('');
          // The eyebrow in the hero ink: capitals are a style, and the text grows with the text size.
          expect(words.style.color, name).toBe(written(color[theme].heroInk));
          expect(words.style.textTransform, name).toBe('uppercase');
          expect(parseFloat(words.style.fontSize), name).toBeCloseTo(
            (typography.eyebrow.style.fontSize ?? 0) * scale,
          );
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the five states, each on the poster ground', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(STATES.plain).toEqual({ label: 'Featured' });
    expect(STATES.issue.issueId).toBe('property-taxes');
    expect(STATES.icon.icon).toBe('clock');
    expect(STATES.unknownIssue.issueId).toBe('not-an-issue');
    expect(PREVIEW).toEqual({});
    expect(Object.keys(GROUND)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(GROUND[state], state).toBe('posterBg');
    }
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const { words, box } = draw(ALL[state]);
      // Read as plain text, in sentence case: no role, no name of its own, and the words not hidden.
      expect(words.textContent, state).toBe(ALL[state].label);
      expect(box.textContent, state).toBe(ALL[state].label);
      expect(box.getAttribute('role'), state).toBeNull();
      expect(box.getAttribute('aria-label'), state).toBeNull();
      expect(words.closest('[aria-hidden="true"]'), state).toBeNull();
      // What stands beside the words is decoration.
      for (const drawing of box.querySelectorAll('svg')) {
        expect(drawing.closest('[aria-hidden="true"]'), state).not.toBeNull();
      }
    }
  });

  it('has no testID and is never a target', () => {
    for (const state of STATE_NAMES) {
      const { box } = draw(ALL[state]);
      expect(document.querySelectorAll('[data-testid]'), state).toHaveLength(0);
      expect(document.querySelectorAll('[role], [tabindex], a, button'), state).toHaveLength(0);
      expect(box.style.cursor, state).toBe('');
    }
  });

  it('respects reduced motion', () => {
    // A pill never moves, with reduced motion or without it.
    for (const reducedMotion of [true, false]) {
      for (const state of STATE_NAMES) {
        const { box } = draw(ALL[state], { reducedMotion });
        for (const part of [box, ...box.querySelectorAll<HTMLElement>('*')]) {
          expect(part.style.transform, state).toBe('');
          expect(part.style.transition, state).toBe('');
          expect(part.style.animationName, state).toBe('');
        }
      }
    }
  });

  it('an issue is a round tile at its light-theme pair in both themes', () => {
    for (const theme of ['light', 'dark'] as const) {
      const { box } = draw(STATES.issue, { theme });
      const tile = box.firstElementChild as HTMLElement;
      expect(tile.style.width, theme).toBe('24px');
      expect(tile.style.height, theme).toBe('24px');
      expect(tile.style.borderRadius, theme).toBe('9999px');
      expect(tile.style.backgroundColor, theme).toBe(written(issue['property-taxes'].tintLight));
      expect(tile.querySelector('path')?.getAttribute('fill'), theme).toBe(
        issue['property-taxes'].light,
      );
      // The tile is as far from the pill's end as from its top.
      expect(box.style.paddingLeft, theme).toBe(`${String(space.x1)}px`);
      // An id this build does not know: the neutral tile of the light theme.
      const unknown = draw(STATES.unknownIssue, { theme }).box.firstElementChild as HTMLElement;
      expect(unknown.style.backgroundColor, theme).toBe(written(color.light.well));
      expect(unknown.style.borderColor, theme).toBe(written(color.light.rule));
    }
  });

  it('an icon is small and in the hero ink', () => {
    for (const theme of ['light', 'dark'] as const) {
      const { box } = draw(STATES.icon, { theme });
      const drawing = box.querySelector('svg');
      expect(drawing?.getAttribute('width'), theme).toBe('16');
      expect(drawing?.querySelector('path')?.getAttribute('stroke'), theme).toBe(
        color[theme].heroInk,
      );
      expect(box.style.paddingLeft, theme).toBe(`${String(space.x3)}px`);
    }
    // A plain pill draws nothing beside its words.
    expect(draw(STATES.plain).box.querySelector('svg')).toBeNull();
  });

  it('a long label stays on one line', () => {
    const { words } = draw(STATES.long);
    // The web writes a one-line limit as a class that keeps the words from wrapping.
    expect(window.getComputedStyle(words).whiteSpace).toBe('nowrap');
  });

  it('the product name, or an issue with an icon, throws', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const label of [BRAND.displayName, `Runs on ${BRAND.displayName.toLowerCase()}`]) {
      cleanup();
      expect(() => {
        renderWithProviders(<Pill label={label} />);
      }, label).toThrow('A pill never carries the product name.');
    }
    cleanup();
    expect(() => {
      renderWithProviders(<Pill label="Featured" issueId="schools" icon="clock" />);
    }).toThrow('A pill takes an issue or an icon, never both.');
    errors.mockRestore();
  });
});
