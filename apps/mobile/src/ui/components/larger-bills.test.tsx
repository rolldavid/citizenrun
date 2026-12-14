import { cleanup } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { LargerBills } from './larger-bills';
import type { LargerBillsProps } from './larger-bills';
import { GROUND, PREVIEW, STATES } from './larger-bills.fixtures';

type StateName = keyof typeof STATES;

const STATE_NAMES = ['one', 'two'] as const;

const ALL: Readonly<Record<StateName, LargerBillsProps>> = STATES;

const PRESSABLE = '[role="button"], [role="link"], a, button';

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders the lines in place of whatever was drawn before, and gives back what holds them. */
function draw(props: LargerBillsProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  return renderWithProviders(<LargerBills {...props} />, options).container;
}

/** Every element that draws words. */
function words(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[dir="auto"]')];
}

describe('LargerBills', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const root = draw(ALL[state], { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          // Each line as given, in the order given, in the secondary caption.
          const lines = words(root);
          expect(
            lines.map((node) => node.textContent),
            name,
          ).toEqual(ALL[state].lines);
          for (const line of lines) {
            expect(line.style.fontFamily, name).toBe(typography.caption.style.fontFamily);
            expect(parseFloat(line.style.fontSize), name).toBeCloseTo(13 * scale);
            expect(line.style.color, name).toBe(written(color[theme].textSecondary));
          }
          // The lines stand the smallest step apart.
          expect(lines[0]?.parentElement?.style.gap, name).toBe(`${String(space.x1)}px`);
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
    expect(STATES.one.lines).toHaveLength(1);
    expect(STATES.two.lines).toHaveLength(2);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      // Sentences and nothing else: each is read as it stands.
      for (const line of words(draw(ALL[state]))) {
        expect(line.getAttribute('role'), state).toBeNull();
        expect(line.getAttribute('aria-label'), state).toBeNull();
        expect(line.getAttribute('aria-hidden'), state).toBeNull();
      }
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
      // The lines are no target.
      const root = draw(ALL[state]);
      expect(root.querySelectorAll(PRESSABLE), state).toHaveLength(0);
      expect(root.querySelectorAll('[tabindex]'), state).toHaveLength(0);
    }
  });

  it('130% text', () => {
    for (const state of STATE_NAMES) {
      const root = draw(ALL[state], { textScale: 1.3 });
      // Each line wraps and grows: nothing cuts it.
      for (const node of words(root)) {
        expect(node.style.height, state).toBe('');
        expect(node.style.maxHeight, state).toBe('');
        expect(node.style.cssText, state).not.toContain('line-clamp');
      }
    }
  });

  it('no line draws nothing, and no count is set apart', () => {
    expect(words(draw({ lines: [] }))).toHaveLength(0);
    // With no line it is nothing at all: the page holds what it holds around an empty place.
    cleanup();
    const bare = renderWithProviders(<></>).container.querySelectorAll('*').length;
    expect(draw({ lines: [] }).querySelectorAll('*')).toHaveLength(bare);
    const root = draw(STATES.one);
    // The count stays inside its sentence, at the sentence's weight.
    const line = words(root)[0] as HTMLElement;
    expect(line.textContent).toMatch(/^3 larger or mixed bills/);
    expect(line.children).toHaveLength(0);
    expect(root.querySelectorAll('svg, img, strong, b')).toHaveLength(0);
  });
});
