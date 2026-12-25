import { cleanup, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, size, space } from '@/ui/tokens';

import { FundingPointer } from './funding-pointer';
import type { FundingPointerProps } from './funding-pointer';
import { GROUND, PREVIEW, STATES } from './funding-pointer.fixtures';

type StateName = keyof typeof STATES;

const STATE_NAMES = ['default', 'underFigures'] as const;

const ALL: Readonly<Record<StateName, FundingPointerProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PRESSABLE = '[role="button"], [role="link"], a, button';

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders one pointer in place of whatever was drawn before, and gives back its link. */
function draw(props: FundingPointerProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<FundingPointer {...props} />, options);
  return screen.getByTestId(props.testID);
}

/** The row the link stands in, in from the edge to where the row's words start. */
function rowOf(link: HTMLElement): HTMLElement {
  const row = link.closest<HTMLElement>('[style*="padding-left"]');
  if (row === null) {
    throw new Error('the link stands in no row');
  }
  return row;
}

/** The line of text inside the link. */
function lineOf(link: HTMLElement): HTMLElement {
  const line = link.querySelector<HTMLElement>('[dir="auto"]');
  if (line === null) {
    throw new Error('the link holds no line of text');
  }
  return line;
}

describe('FundingPointer', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const link = draw(ALL[state], { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          expect(link.textContent, name).toBe(ALL[state].text);
          // The words are a secondary caption, underlined line by line as they wrap.
          const run = lineOf(link);
          const words = run.firstElementChild as HTMLElement;
          expect(parseFloat(run.style.fontSize), name).toBeCloseTo(13 * scale);
          expect(run.style.color, name).toBe(written(color[theme].textSecondary));
          expect(words.style.textDecorationLine, name).toBe('underline');
          expect(words.style.whiteSpace, name).toBe('normal');
          // A small step under the person's row, in from the edge to where the row's words start.
          const row = rowOf(link);
          expect(row.style.marginTop, name).toBe(`${String(space.x2)}px`);
          expect(row.style.paddingLeft, name).toBe(
            ALL[state].underFigures === true
              ? `${String(space.rowPadding)}px`
              : `${String(space.rowPadding + size.avatar.sm + space.x3)}px`,
          );
          expect(row.style.paddingRight, name).toBe(`${String(space.rowPadding)}px`);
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
    expect(STATES.default.testID).toBe('gallery.funding-pointer-default');
    expect(STATES.default.href).toBe('/c/dana-fixture/funding');
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const link = draw(ALL[state]);
      // One link, named by its own words, to the person's funding page.
      expect(screen.getByRole('link', { name: ALL[state].said ?? ALL[state].text }), state).toBe(
        link,
      );
      expect(link.getAttribute('href'), state).toBe(ALL[state].href);
      expect(link.getAttribute('target'), state).toBeNull();
      expect(document.querySelectorAll(PRESSABLE), state).toHaveLength(1);
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const link = draw(ALL[state]);
      expect(ALL[state].testID, state).toMatch(TEST_ID);
      expect(link.getAttribute('data-testid'), state).toBe(ALL[state].testID);
      for (const element of document.querySelectorAll(PRESSABLE)) {
        expect(element.getAttribute('data-testid') ?? '', state).toMatch(TEST_ID);
      }
    }
  });

  it('respects reduced motion', () => {
    // A line of words: nothing of it moves, with motion or without.
    for (const reducedMotion of [true, false]) {
      for (const state of STATE_NAMES) {
        const row = rowOf(draw(ALL[state], { reducedMotion }));
        for (const part of [row, ...row.querySelectorAll<HTMLElement>('*')]) {
          expect(part.style.transform, state).toBe('');
          expect(part.style.transition, state).toBe('');
          expect(part.style.animationName, state).toBe('');
        }
      }
    }
  });

  it('44-point targets', () => {
    // The link is a target high, and its row holds nothing else that can be pressed.
    for (const state of STATE_NAMES) {
      const link = draw(ALL[state]);
      const row = rowOf(link);
      const inside = link.querySelector<HTMLElement>('[style*="min-height"]');
      expect(inside?.style.minHeight, state).toBe(`${String(size.target)}px`);
      expect(size.target, state).toBeGreaterThanOrEqual(44);
      expect(row.querySelectorAll(PRESSABLE), state).toHaveLength(1);
    }
  });

  it('130% text', () => {
    for (const state of STATE_NAMES) {
      const link = draw(ALL[state], { textScale: 1.3 });
      const row = rowOf(link);
      // The row grows with its words: a least height, and no height of its own.
      expect(row.style.height, state).toBe('');
      for (const node of [link, lineOf(link)]) {
        expect(node.style.height, state).toBe('');
        expect(node.style.maxHeight, state).toBe('');
        expect(node.style.cssText, state).not.toContain('line-clamp');
      }
    }
  });

  it('carries its words and nothing else', () => {
    const link = draw({ ...STATES.default, text: 'Funding on record. See funding.' });
    const row = rowOf(link);
    expect(row.textContent).toBe('Funding on record. See funding.');
    // No icon, tag or count stands beside the words.
    expect(row.querySelectorAll('svg')).toHaveLength(0);
    expect(row.querySelectorAll('[dir="auto"]')).toHaveLength(1);
  });
});
