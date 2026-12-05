import { cleanup, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, rule, space } from '@/ui/tokens';

import { FundingFooter } from './funding-footer';
import type { FundingFooterProps } from './funding-footer';
import { GROUND, PREVIEW, STATES } from './funding-footer.fixtures';

type StateName = keyof typeof STATES;

const STATE_NAMES = ['plain', 'withNote'] as const;

const ALL: Readonly<Record<StateName, FundingFooterProps>> = STATES;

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
  renderWithProviders(<FundingFooter {...ALL[state]} />, options);
  return screen.getByTestId(ALL[state].testID);
}

/** Every element that draws words. */
function words(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[dir="auto"]')];
}

describe('FundingFooter', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const root = draw(state, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          const fixture = ALL[state];
          // A rule starts it, then the line a small step under the rule.
          const line = root.firstElementChild as HTMLElement;
          expect(line.getAttribute('aria-hidden'), name).toBe('true');
          expect(line.style.height, name).toBe(`${String(rule.hairline)}px`);
          const text = screen.getByText(fixture.text);
          expect(text.parentElement?.style.marginTop, name).toBe(`${String(space.x3)}px`);
          // Every line is a secondary caption, the note under the text.
          const expected = fixture.note === null ? [fixture.text] : [fixture.text, fixture.note];
          expect(
            words(root).map((node) => node.textContent),
            name,
          ).toEqual(expected);
          for (const node of words(root)) {
            expect(parseFloat(node.style.fontSize), name).toBeCloseTo(13 * scale);
            expect(node.style.color, name).toBe(written(color[theme].textSecondary));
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
      expect(ALL[state].testID, state).toBe(`gallery.funding-footer-${kebab(state)}`);
    }
    expect(STATES.plain.note).toBeNull();
    expect(STATES.withNote.note).toBe('Some lines need a newer version of the app.');
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    // Plain words that a screen reader reads in order; the rule is hidden from it.
    for (const state of STATE_NAMES) {
      const root = draw(state);
      expect(root.querySelectorAll('[aria-hidden="true"]'), state).toHaveLength(1);
      expect(root.querySelectorAll('[role]'), state).toHaveLength(0);
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const root = draw(state);
      expect(ALL[state].testID, state).toMatch(TEST_ID);
      expect(root.getAttribute('data-testid'), state).toBe(ALL[state].testID);
    }
  });

  it('respects reduced motion', () => {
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
    // Never behind a tap: nothing in it can be pressed.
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

  it('is drawn in full, never collapsed', () => {
    const root = draw('withNote');
    expect(root.textContent).toBe(`${STATES.withNote.text}${STATES.withNote.note}`);
    for (const part of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
      expect(part.style.display).not.toBe('none');
      expect(part.getAttribute('aria-expanded')).toBeNull();
    }
  });
});
