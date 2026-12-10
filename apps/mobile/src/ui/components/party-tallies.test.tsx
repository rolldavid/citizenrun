import { cleanup } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { PartyTallies } from './party-tallies';
import type { PartyTalliesProps } from './party-tallies';
import { GROUND, PREVIEW, STATES } from './party-tallies.fixtures';

type StateName = keyof typeof STATES;

const STATE_NAMES = ['twoParties', 'long'] as const;

const ALL: Readonly<Record<StateName, PartyTalliesProps>> = STATES;

const PRESSABLE = '[role="button"], [role="link"], a, button';

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders one line in place of whatever was drawn before, and gives back what holds it. */
function draw(props: PartyTalliesProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  return renderWithProviders(<PartyTallies {...props} />, options).container;
}

/** Every element that draws words. */
function words(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[dir="auto"]')];
}

describe('PartyTallies', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const root = draw(ALL[state], { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          // One line, the sentence as given, in the secondary caption.
          const lines = words(root);
          expect(lines, name).toHaveLength(1);
          const line = lines[0] as HTMLElement;
          expect(line.textContent, name).toBe(ALL[state].text);
          expect(line.style.fontFamily, name).toBe(typography.caption.style.fontFamily);
          expect(parseFloat(line.style.fontSize), name).toBeCloseTo(13 * scale);
          expect(line.style.color, name).toBe(written(color[theme].textSecondary));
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
    // The segments are joined with "; ", and the long state names as many parties as a line holds.
    expect(STATES.twoParties.text.split('; ')).toHaveLength(2);
    expect(STATES.long.text.split('; ')).toHaveLength(5);
    for (const state of STATE_NAMES) {
      for (const segment of ALL[state].text.split('; ')) {
        expect(segment, state).toMatch(/^Fixture Party [A-E] \d+ yes, \d+ no$/);
      }
    }
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const root = draw(ALL[state]);
      // A sentence and nothing else: it is read as it stands and has no role of its own.
      const line = words(root)[0] as HTMLElement;
      expect(line.getAttribute('role'), state).toBeNull();
      expect(line.getAttribute('aria-label'), state).toBeNull();
      expect(line.getAttribute('aria-hidden'), state).toBeNull();
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      // Nothing in it can be pressed, so nothing in it needs an id.
      expect(draw(ALL[state]).querySelectorAll(PRESSABLE), state).toHaveLength(0);
    }
  });

  it('respects reduced motion', () => {
    for (const reducedMotion of [true, false]) {
      for (const state of STATE_NAMES) {
        const root = draw(ALL[state], { reducedMotion });
        // Nothing here moves, with or without the setting.
        for (const part of root.querySelectorAll<HTMLElement>('*')) {
          expect(part.style.transform, state).toBe('');
          expect(part.style.transition, state).toBe('');
          expect(part.style.animationName, state).toBe('');
        }
      }
    }
  });

  it('44-point targets', () => {
    for (const state of STATE_NAMES) {
      // A party tally is no target: the row it stands in carries the tap.
      const root = draw(ALL[state]);
      expect(root.querySelectorAll(PRESSABLE), state).toHaveLength(0);
      expect(root.querySelectorAll('[tabindex]'), state).toHaveLength(0);
    }
  });

  it('130% text', () => {
    for (const state of STATE_NAMES) {
      const root = draw(ALL[state], { textScale: 1.3 });
      // The line wraps and grows: nothing cuts it.
      for (const node of words(root)) {
        expect(node.style.height, state).toBe('');
        expect(node.style.maxHeight, state).toBe('');
        expect(node.style.cssText, state).not.toContain('line-clamp');
        expect(node.style.whiteSpace, state).not.toBe('nowrap');
      }
    }
  });

  it('a party is words, never a color, a tag or a column', () => {
    for (const theme of ['light', 'dark'] as const) {
      for (const state of STATE_NAMES) {
        const root = draw(ALL[state], { theme });
        const line = words(root)[0] as HTMLElement;
        // The whole sentence is one run of text: no party is its own element.
        expect(line.children, state).toHaveLength(0);
        expect(root.querySelectorAll('svg, img'), state).toHaveLength(0);
        // The line has no ground, no edge and one ink.
        expect(line.style.backgroundColor, state).toBe('');
        expect(line.style.borderColor, state).toBe('');
        expect(line.style.color, state).toBe(written(color[theme].textSecondary));
      }
    }
  });
});
