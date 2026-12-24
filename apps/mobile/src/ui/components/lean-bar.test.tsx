import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, size } from '@/ui/tokens';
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

/** The part hidden from screen readers, and the head, the track, its tick and its disc inside it. */
function partsOf(root: HTMLElement): {
  hidden: HTMLElement;
  head: HTMLElement;
  track: HTMLElement;
  tick: HTMLElement;
  disc: HTMLElement;
} {
  const hidden = root.firstElementChild;
  const [head, track] = hidden === null ? [] : [...hidden.children];
  const [tick, disc] = track === undefined ? [] : [...track.children];
  if (
    !(hidden instanceof HTMLElement) ||
    !(head instanceof HTMLElement) ||
    !(track instanceof HTMLElement) ||
    !(tick instanceof HTMLElement) ||
    !(disc instanceof HTMLElement)
  ) {
    throw new Error('the bar draws no head, track, tick and disc');
  }
  return { hidden, head, track, tick, disc };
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
          // Large text puts the figure over the sides, so no word of theirs is cut.
          const said =
            scale === 1
              ? [props.leadingLabel, props.text, props.trailingLabel]
              : [props.text, props.leadingLabel, props.trailingLabel];
          expect(root.textContent, name).toBe(
            `${said.join('')}${props.approximate ? APPROXIMATE : ''}`,
          );
          const figure = screen.getByText(props.text);
          expectRole(figure, 'heading', scale, name);
          expect(figure.style.color, name).toBe(written(color[theme].text));
          for (const label of [props.leadingLabel, props.trailingLabel]) {
            const side = screen.getByText(label);
            expectRole(side, 'label', scale, name);
            expect(side.style.color, name).toBe(written(color[theme].textSecondary));
          }
          if (props.approximate) {
            const word = screen.getByText(APPROXIMATE);
            expectRole(word, 'caption', scale, name);
            expect(word.style.color, name).toBe(written(color[theme].textSecondary));
          }
          if (scale !== 1) continue;
          // One neutral track of the progress height across the measure.
          const { track } = partsOf(root);
          expect(parseFloat(track.style.height), name).toBe(size.progress);
          expect(track.style.backgroundColor, name).toBe(written(color[theme].track));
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
    const { hidden, head, track } = partsOf(root);
    expect(hidden.getAttribute('aria-hidden')).toBe('true');
    for (const part of [head, track]) {
      expect(hidden.contains(part)).toBe(true);
    }
    // Nothing inside is a stop or a name of its own.
    expect(root.querySelectorAll('[tabindex], [role], [aria-label]')).toHaveLength(0);
  });

  it('the disc stands where the district votes', () => {
    const cases: readonly (readonly [StateName, string])[] = [
      ['dem', '38%'],
      ['rep', '65%'],
      ['approximate', '62.75%'],
      ['even', '49.6%'],
      // Never past an end.
      ['strong', '0%'],
    ];
    for (const [state, left] of cases) {
      const { tick, disc, track } = partsOf(draw(ALL[state]));
      expect(disc.style.left, state).toBe(left);
      expect(tick.style.left, state).toBe('50%');
      // Nothing fills the track: the tick and the disc are all it holds.
      expect(track.children, state).toHaveLength(2);
      // The disc is centered on its place.
      expect(parseFloat(disc.style.marginLeft), state).toBe(-parseFloat(disc.style.width) / 2);
    }
    expect(partsOf(draw({ ...STATES.rep, points: -140, text: 'R+140' })).disc.style.left).toBe(
      '100%',
    );
  });

  it('the figure stands between the two sides', () => {
    for (const state of ['dem', 'rep'] as const) {
      const { head } = partsOf(draw(STATES[state]));
      expect(head.style.alignItems).toBe('baseline');
      expect([...head.children].map((child) => child.textContent)).toEqual([
        'More Democratic',
        STATES[state].text,
        'More Republican',
      ]);
    }
  });

  it('unknown', () => {
    const root = draw(STATES.unknown);
    expect(screen.getByText(UNKNOWN)).toBeDefined();
    expect(screen.queryByText('More Democratic')).toBeNull();
    expect(screen.queryByText('More Republican')).toBeNull();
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
      // The track, the tick, and the disc in the text's color in a ring of its card's ground.
      const tokens = color[theme];
      expect(new Set(fills), theme).toEqual(
        new Set([written(tokens.track), written(tokens.rule), written(tokens.text)]),
      );
      // The unknown tag's outline is the other border.
      expect(new Set(borders), theme).toEqual(
        new Set([written(tokens.surface), written(tokens.rule)]),
      );
      for (const value of [...fills, ...borders]) {
        expect(value, theme).not.toBe(written(color[theme].accent));
        expect(value, theme).not.toBe(written(color[theme].brand));
        expect(value, theme).not.toBe(written(color[theme].danger));
      }
    }
  });
});
