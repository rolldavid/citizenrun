import { cleanup, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color } from '@/ui/tokens';

import { UnderReview } from './under-review';
import type { UnderReviewProps } from './under-review';
import { GROUND, PREVIEW, STATES } from './under-review.fixtures';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// An interface icon loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

type StateName = keyof typeof STATES;

const STATE_NAMES = ['plain', 'withContext'] as const;

const ALL: Readonly<Record<StateName, UnderReviewProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PRESSABLE = '[role="button"], [role="link"], a, button';

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one state in place of whatever was drawn before, and gives back its root. */
function draw(state: StateName, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<UnderReview {...ALL[state]} />, options);
  return screen.getByTestId(ALL[state].testID ?? '');
}

/** Every element that draws words. */
function words(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[dir="auto"]')];
}

describe('UnderReview', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const root = draw(state, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          const fixture = ALL[state];
          // The line in body, in the notice.
          const line = screen.getByText(fixture.text);
          expect(parseFloat(line.style.fontSize), name).toBeCloseTo(16 * scale);
          expect(line.style.color, name).toBe(written(color[theme].text));
          expect(line.closest('[role="status"]'), name).not.toBeNull();
          // What stays visible stands over the notice, in the secondary caption.
          if (fixture.context === undefined) {
            expect(words(root), name).toHaveLength(1);
          } else {
            const context = screen.getByText(fixture.context);
            expect(parseFloat(context.style.fontSize), name).toBeCloseTo(13 * scale);
            expect(context.style.color, name).toBe(written(color[theme].textSecondary));
            expect(context.closest('[role="status"]'), name).toBeNull();
            expect(
              words(root).map((node) => node.textContent),
              name,
            ).toEqual([fixture.context, fixture.text]);
          }
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.under-review-${kebab(state)}`);
    }
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const root = draw(state);
      // One status, which holds the line; a screen reader hears it there.
      const statuses = screen.getAllByRole('status');
      expect(statuses, state).toHaveLength(1);
      expect(statuses[0]?.textContent, state).toBe(ALL[state].text);
      expect(root.contains(statuses[0] ?? null), state).toBe(true);
      // The notice's icon is hidden: the words say what it is.
      for (const icon of root.querySelectorAll('svg')) {
        expect(icon.closest('[aria-hidden="true"]'), state).not.toBeNull();
      }
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const root = draw(state);
      expect(ALL[state].testID, state).toMatch(TEST_ID);
      expect(root.getAttribute('data-testid'), state).toBe(ALL[state].testID);
    }
    // With no id it still draws, and carries none.
    cleanup();
    renderWithProviders(<UnderReview text="Under review" />);
    expect(screen.getByRole('status').textContent).toBe('Under review');
    expect(document.querySelectorAll('[data-testid]')).toHaveLength(0);
  });

  it('respects reduced motion', () => {
    // Nothing of it moves, with motion or without.
    for (const reducedMotion of [true, false]) {
      for (const state of STATE_NAMES) {
        const root = draw(state, { reducedMotion });
        for (const part of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
          expect(part.style.transform, state).toBe('');
          expect(part.style.transition, state).toBe('');
          expect(part.style.animationName, state).toBe('');
        }
      }
    }
  });

  it('44-point targets', () => {
    // It is no press target: nothing in it can be pressed, so nothing needs a target's size.
    for (const state of STATE_NAMES) {
      const root = draw(state);
      expect(root.querySelectorAll(PRESSABLE), state).toHaveLength(0);
      expect(root.querySelectorAll('[tabindex]'), state).toHaveLength(0);
    }
  });

  it('130% text', () => {
    for (const state of STATE_NAMES) {
      const root = draw(state, { textScale: 1.3 });
      for (const node of words(root)) {
        expect(node.style.height, state).toBe('');
        expect(node.style.maxHeight, state).toBe('');
        expect(node.style.cssText, state).not.toContain('line-clamp');
      }
    }
  });

  it('gives no reason, reporter or date, and no color of its own', () => {
    for (const theme of ['light', 'dark'] as const) {
      const root = draw('plain', { theme });
      expect(root.textContent, theme).toBe('Under review');
      for (const token of [color[theme].success, color[theme].danger]) {
        const shade = written(token);
        for (const part of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
          expect(part.style.color, theme).not.toBe(shade);
          expect(part.style.backgroundColor, theme).not.toBe(shade);
          expect(part.style.borderColor, theme).not.toBe(shade);
        }
        for (const path of root.querySelectorAll('path')) {
          expect(path.getAttribute('stroke'), theme).not.toBe(token);
        }
      }
    }
  });
});
