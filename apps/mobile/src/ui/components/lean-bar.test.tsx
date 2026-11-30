import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, rule, size } from '@/ui/tokens';
import { typography } from '@/ui/typography';
import type { TypeRole } from '@/ui/typography';

import { LeanBar } from './lean-bar';
import type { LeanBarProps } from './lean-bar';
import { GROUND, PREVIEW, STATES } from './lean-bar.fixtures';

type StateName = keyof typeof STATES;

const STATE_NAMES = ['dem', 'rep', 'approximate', 'even', 'strong', 'unknown'] as const;

const ALL: Readonly<Record<StateName, LeanBarProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const UNKNOWN = 'not known yet';
const APPROXIMATE = 'Approximate';
const THEMES = ['light', 'dark'] as const;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders one bar, in place of whatever was drawn before, and gives back its root. */
function draw(props: LeanBarProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<LeanBar {...props} />, options);
  if (props.testID === undefined) {
    throw new Error('every fixture bar has a testID');
  }
  return screen.getByTestId(props.testID);
}

/** The part hidden from screen readers, and the figure row, the bar and the labels inside it. */
function partsOf(root: HTMLElement): {
  hidden: HTMLElement;
  figureRow: HTMLElement;
  bar: HTMLElement;
  fill: HTMLElement;
  labels: HTMLElement;
} {
  const hidden = root.firstElementChild;
  const [figureRow, bar, labels] = hidden === null ? [] : [...hidden.children];
  const fill = bar?.firstElementChild;
  if (
    !(hidden instanceof HTMLElement) ||
    !(figureRow instanceof HTMLElement) ||
    !(bar instanceof HTMLElement) ||
    !(fill instanceof HTMLElement) ||
    !(labels instanceof HTMLElement)
  ) {
    throw new Error('the bar draws no figure, bar and labels');
  }
  return { hidden, figureRow, bar, fill, labels };
}

function expectRole(words: HTMLElement, role: TypeRole, scale: number, name: string): void {
  const style = typography[role].style;
  expect(words.style.fontFamily, name).toContain(String(style.fontFamily));
  expect(parseFloat(words.style.fontSize), name).toBeCloseTo((style.fontSize ?? 0) * scale);
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('LeanBar', () => {
  it('renders every state', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of THEMES) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const props = ALL[state];
          const root = draw(props, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          if (props.text === null) {
            expect(root.textContent, name).toBe(UNKNOWN);
            continue;
          }
          expect(root.textContent, name).toBe(
            `${props.text}${props.approximate ? APPROXIMATE : ''}${props.leadingLabel}${props.trailingLabel}`,
          );
          const figure = screen.getByText(props.text);
          expectRole(figure, 'numeralHeading', scale, name);
          expect(figure.style.color, name).toBe(written(color[theme].text));
          for (const label of [props.leadingLabel, props.trailingLabel]) {
            expectRole(screen.getByText(label), 'caption', scale, name);
          }
          if (props.approximate) {
            const word = screen.getByText(APPROXIMATE);
            expectRole(word, 'caption', scale, name);
            expect(word.style.color, name).toBe(written(color[theme].textSecondary));
          }
          // One round bar of the progress height across the measure, in its outline.
          const { bar } = partsOf(root);
          expect(parseFloat(bar.style.height), name).toBe(size.progress);
          expect(parseFloat(bar.style.borderTopWidth), name).toBe(rule.control);
          expect(bar.style.borderTopColor, name).toBe(written(color[theme].rule));
          expect(bar.style.overflow || bar.style.overflowX, name).toBe('hidden');
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      const root = draw(props);
      expect(screen.getByRole('img', { name: props.accessibilityLabel }), state).toBe(root);
      expect(screen.getAllByRole('img'), state).toHaveLength(1);
    }
  });

  it('has a testID', () => {
    // The bar is one element: its id is the root's, and nothing inside it carries one.
    for (const state of STATE_NAMES) {
      const root = draw(ALL[state]);
      const ids = [...document.querySelectorAll('[data-testid]')].map((element) =>
        element.getAttribute('data-testid'),
      );
      expect(ids, state).toEqual([`gallery.lean-bar-${state}`]);
      expect(root.getAttribute('data-testid'), state).toMatch(TEST_ID);
    }
  });

  it('respects reduced motion', () => {
    // Nothing of the bar moves, with reduced motion or without it.
    for (const reducedMotion of [true, false]) {
      for (const state of STATE_NAMES) {
        const root = draw(ALL[state], { reducedMotion });
        for (const part of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
          expect(part.style.transform, state).toBe('');
          expect(part.style.transition, state).toBe('');
          expect(part.style.animationName, state).toBe('');
        }
      }
    }
  });

  it('shows not known yet', () => {
    const root = draw(STATES.unknown);
    expect(screen.getByText(UNKNOWN)).toBeDefined();
    expect(root.textContent).toBe(UNKNOWN);
  });

  it('one element with the caller’s sentence', () => {
    const root = draw(STATES.dem);
    expect(screen.getByRole('img', { name: 'Leans Democratic by 12 points.' })).toBe(root);
    const { hidden, figureRow, bar, labels } = partsOf(root);
    expect(hidden.getAttribute('aria-hidden')).toBe('true');
    for (const part of [figureRow, bar, labels]) {
      expect(hidden.contains(part)).toBe(true);
    }
    // Nothing inside is a stop or a name of its own.
    expect(root.querySelectorAll('[tabindex], [role], [aria-label]')).toHaveLength(0);
  });

  it('the share', () => {
    const cases: readonly (readonly [StateName, string, string])[] = [
      ['dem', '56%', 'flex-start'],
      ['rep', '57.5%', 'flex-end'],
      ['approximate', '56.375%', 'flex-end'],
      ['strong', '90%', 'flex-start'],
      ['even', '50.2%', 'flex-start'],
    ];
    for (const [state, width, from] of cases) {
      const { bar, fill } = partsOf(draw(ALL[state]));
      expect(fill.style.width, state).toBe(width);
      expect(bar.style.justifyContent, state).toBe(from);
      // The fill is the bar's one child; the rest of the bar is empty.
      expect(bar.children, state).toHaveLength(1);
    }
    // The share never passes the whole bar.
    const { fill } = partsOf(draw({ ...STATES.strong, points: 140, text: 'D+140' }));
    expect(fill.style.width).toBe('100%');
  });

  it('the figure at the leading end', () => {
    expect(partsOf(draw(STATES.dem)).figureRow.style.justifyContent).toBe('flex-start');
    expect(partsOf(draw(STATES.rep)).figureRow.style.justifyContent).toBe('flex-end');
    const { figureRow } = partsOf(draw(STATES.approximate));
    expect(figureRow.style.justifyContent).toBe('flex-end');
    expect(figureRow.style.alignItems).toBe('baseline');
    // "Approximate" stands beside the figure, after it, on its row.
    expect([...figureRow.children].map((child) => child.textContent)).toEqual([
      'R+13',
      APPROXIMATE,
    ]);
    expect(partsOf(draw(STATES.dem)).figureRow.textContent).toBe('D+12');
    // The party words stand at the two ends, the leading one first.
    const { labels } = partsOf(draw(STATES.rep));
    expect(labels.style.justifyContent).toBe('space-between');
    expect([...labels.children].map((child) => child.textContent)).toEqual([
      'Democratic',
      'Republican',
    ]);
  });

  it('unknown', () => {
    const root = draw(STATES.unknown);
    expect(screen.getByText(UNKNOWN)).toBeDefined();
    expect(screen.queryByText('Democratic')).toBeNull();
    expect(screen.queryByText('Republican')).toBeNull();
    expect(root.firstElementChild?.children).toHaveLength(1);
    // Points with no figure is a caller's mistake, caught in development.
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => draw({ ...STATES.dem, points: 5, text: null })).toThrow();
    errors.mockRestore();
  });

  it('no party color', () => {
    for (const theme of THEMES) {
      const fills = new Set<string>();
      const borders = new Set<string>();
      for (const state of STATE_NAMES) {
        const root = draw(ALL[state], { theme });
        for (const part of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
          expect(part.style.backgroundImage, state).toBe('');
          if (part.style.backgroundColor !== '') fills.add(part.style.backgroundColor);
          if (part.style.borderTopColor !== '') borders.add(part.style.borderTopColor);
        }
      }
      // The brand fill whichever party leads, and the rule outline: never Run red, never a gradient.
      expect([...fills], theme).toEqual([written(color[theme].brand)]);
      expect([...borders], theme).toEqual([written(color[theme].rule)]);
      for (const value of [...fills, ...borders]) {
        expect(value, theme).not.toBe(written(color[theme].accent));
        expect(value, theme).not.toBe(written(color[theme].danger));
      }
    }
  });
});
