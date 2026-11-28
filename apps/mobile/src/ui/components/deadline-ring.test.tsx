import { act, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { clearOncePerItem, motion } from '@/ui/motion';
import { color, gradient, size } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { DeadlineRing } from './deadline-ring';
import type { DeadlineRingProps } from './deadline-ring';
import { GROUND, PREVIEW, STATES } from './deadline-ring.fixtures';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// A ring loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a ring loads no asset');
  },
}));

type StateName = keyof typeof STATES;

const STATE_NAMES = ['twelve', 'five', 'zero', 'fortyTwo', 'size120', 'withMotion'] as const;

const ALL: Readonly<Record<StateName, DeadlineRingProps>> = STATES;

/** The days of thirty each state's arc covers and the count it shows. */
const EXPECTED: Readonly<Record<StateName, { lit: number; count: string; side: number }>> = {
  twelve: { lit: 12, count: '12', side: 96 },
  five: { lit: 5, count: '5', side: 96 },
  zero: { lit: 0, count: '0', side: 96 },
  fortyTwo: { lit: 30, count: '42', side: 96 },
  size120: { lit: 12, count: '12', side: 120 },
  withMotion: { lit: 12, count: '12', side: 96 },
};

/** Two frames: a timed run lands on the first frame at or after its end. */
const FRAME_SLACK_MS = 40;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders one ring, in place of whatever was drawn before, and gives back its box. */
function draw(props: DeadlineRingProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  const { container } = renderWithProviders(<DeadlineRing {...props} />, options);
  const ring = container.querySelector<HTMLElement>('[aria-hidden="true"]');
  if (ring === null) {
    throw new Error('the ring draws no box');
  }
  return ring;
}

/** The whole circle, the arc on it when anything is filled, and the part that holds the count. */
function partsOf(ring: HTMLElement): {
  track: SVGCircleElement;
  arc: SVGCircleElement | null;
  center: HTMLElement;
} {
  const [track, arc] = [...ring.querySelectorAll('circle')];
  const center = ring.firstElementChild?.lastElementChild;
  if (track === undefined || !(center instanceof HTMLElement)) {
    throw new Error('the ring draws nothing');
  }
  return { track, arc: arc ?? null, center };
}

/** The length of the whole circle's stroke at a side. */
function aroundOf(side: number): number {
  return 2 * Math.PI * ((side - size.ring.strokeShare * side) / 2);
}

/** The share of the circle an arc covers, read from its stroke; nothing where it is clear. */
function shareOf(arc: SVGCircleElement | null): number {
  if (arc === null || arc.getAttribute('stroke-opacity') === '0') {
    return 0;
  }
  const around = Number(arc.getAttribute('stroke-dasharray'));
  return 1 - Number(arc.getAttribute('stroke-dashoffset')) / around;
}

afterEach(() => {
  vi.useRealTimers();
  clearOncePerItem();
});

describe('DeadlineRing', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const ring = draw(ALL[state], { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          const { side, lit, count } = EXPECTED[state];
          const { track, arc, center } = partsOf(ring);
          // A square box that the text size does not change.
          expect(ring.style.width, name).toBe(`${String(side)}px`);
          expect(ring.style.height, name).toBe(`${String(side)}px`);
          // The whole circle in the track color, its stroke a share of the diameter.
          expect(track.getAttribute('stroke'), name).toBe(color[theme].track);
          expect(Number(track.getAttribute('stroke-width')), name).toBeCloseTo(
            size.ring.strokeShare * side,
          );
          expect(track.getAttribute('fill'), name).toBe('none');
          if (lit === 0) {
            // No days left: the track alone.
            expect(arc, name).toBeNull();
          } else {
            // One arc in the ring gradient with round ends, from twelve o'clock, the days of thirty.
            expect(arc?.getAttribute('stroke'), name).toMatch(/^url\(#/);
            expect(arc?.getAttribute('stroke-linecap'), name).toBe('round');
            expect(arc?.getAttribute('transform'), name).toBe(
              `rotate(-90 ${String(side / 2)} ${String(side / 2)})`,
            );
            expect(Number(arc?.getAttribute('stroke-dasharray')), name).toBeCloseTo(aroundOf(side));
            // An item seen for the first time starts with nothing drawn: its own case follows it.
            if (state !== 'withMotion') {
              expect(shareOf(arc), name).toBeCloseTo(lit / 30);
            }
          }
          const stops = [...ring.querySelectorAll('stop')].map((stop) =>
            stop.getAttribute('stop-color'),
          );
          expect(stops, name).toEqual(gradient[theme].ring.stops.map(([stop]) => stop));
          expect(center.textContent, name).toBe(count);
          expect(ring.textContent, name).toBe(count);
        }
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the six states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(STATES.twelve).toEqual({ daysLeft: 12 });
    expect(STATES.five).toEqual({ daysLeft: 5 });
    expect(STATES.zero).toEqual({ daysLeft: 0 });
    expect(STATES.fortyTwo).toEqual({ daysLeft: 42 });
    expect(STATES.size120).toEqual({ daysLeft: 12, size: 120 });
    expect(STATES.withMotion).toEqual({ daysLeft: 12, itemKey: 'fixture-deadline-ring' });
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const ring = draw(ALL[state]);
      // Decoration: no role and no name, on the ring or on anything in it.
      for (const part of [ring, ...ring.querySelectorAll<HTMLElement>('*')]) {
        expect(part.getAttribute('role'), state).toBeNull();
        expect(part.getAttribute('aria-label'), state).toBeNull();
        expect(part.getAttribute('tabindex'), state).toBeNull();
      }
    }
  });

  it('has a testID', () => {
    // The ring takes no id: the block that holds it carries one, and the ring is found through it.
    for (const state of STATE_NAMES) {
      draw(ALL[state]);
      expect(document.querySelectorAll('[data-testid]'), state).toHaveLength(0);
    }
  });

  it('respects reduced motion', () => {
    vi.useFakeTimers();
    // A ring that is not seen for the first time is still, with reduced motion or without.
    for (const reducedMotion of [true, false]) {
      for (const state of STATE_NAMES) {
        if (state === 'withMotion') continue;
        const ring = draw(ALL[state], { reducedMotion });
        for (const part of [ring, ...ring.querySelectorAll<HTMLElement>('div')]) {
          expect(part.style.transition, state).toBe('');
          expect(part.style.animationName, state).toBe('');
          expect(part.style.opacity, state).toBe('');
        }
        expect(shareOf(partsOf(ring).arc), state).toBeCloseTo(EXPECTED[state].lit / 30);
      }
    }

    // Seen for the first time under reduced motion, the arc stands at its value at once.
    clearOncePerItem();
    const { arc, center } = partsOf(draw(STATES.withMotion, { reducedMotion: true }));
    expect(shareOf(arc)).toBeCloseTo(EXPECTED.withMotion.lit / 30);
    act(() => {
      vi.advanceTimersByTime(motion.duration.ringFillDelay + motion.duration.ringFill);
    });
    expect(shareOf(arc)).toBeCloseTo(EXPECTED.withMotion.lit / 30);
    // The count never moves.
    expect(center.style.transform).toBe('');
    expect(center.style.opacity).toBe('');
  });

  it('shows not known yet', () => {
    // The ring has no unknown state: a window nobody knows draws no ring at all (C-DeadlineBlock).
    // With no days left it fills nothing and says 0: never a negative count and never a blank.
    for (const daysLeft of [0, -3]) {
      const ring = draw({ daysLeft });
      const { arc, center } = partsOf(ring);
      expect(arc, String(daysLeft)).toBeNull();
      expect(center.textContent, String(daysLeft)).toBe('0');
      expect(ring.textContent, String(daysLeft)).not.toContain('not known yet');
    }
  });

  it("the arc is the days left of thirty, from twelve o'clock", () => {
    const share = (daysLeft: number): number => shareOf(partsOf(draw({ daysLeft })).arc);
    expect(share(12)).toBeCloseTo(12 / 30);
    expect(share(1)).toBeCloseTo(1 / 30);
    expect(share(30)).toBeCloseTo(1);
    // More than thirty days fills the ring, and none leaves the track alone.
    expect(share(42)).toBeCloseTo(1);
    expect(share(0)).toBe(0);
    // The stroke of a circle starts at three o'clock: a quarter turn back stands it at twelve.
    for (const state of ['twelve', 'size120'] as const) {
      const side = EXPECTED[state].side;
      const { arc } = partsOf(draw(ALL[state]));
      expect(arc?.getAttribute('transform'), state).toBe(
        `rotate(-90 ${String(side / 2)} ${String(side / 2)})`,
      );
    }
    // The ring never changes color as the days run out: the same gradient at five days as at twelve.
    const stopsOf = (daysLeft: number): (string | null)[] =>
      [...draw({ daysLeft }).querySelectorAll('stop')].map((stop) =>
        stop.getAttribute('stop-color'),
      );
    expect(stopsOf(5)).toEqual(stopsOf(12));
    // One arc, never a dial of marks.
    expect(draw({ daysLeft: 12 }).querySelectorAll('circle')).toHaveLength(2);
  });

  it('the count in the center', () => {
    const { center } = partsOf(draw(STATES.twelve));
    const count = center.firstElementChild;
    if (!(count instanceof HTMLElement)) {
      throw new Error('the ring draws no count');
    }
    expect(count.textContent).toBe('12');
    const style = typography.numeralTitle.style;
    expect(count.style.fontFamily).toContain(String(style.fontFamily));
    expect(parseFloat(count.style.fontSize)).toBeCloseTo(style.fontSize ?? 0);
    expect(count.style.color).toBe(written(color.light.text));
    // Centered over the whole box.
    expect(center.style.position).toBe('absolute');
    expect(center.style.alignItems).toBe('center');
    expect(center.style.justifyContent).toBe('center');
    // The count is the days themselves, past the thirty the arc can show.
    expect(partsOf(draw(STATES.fortyTwo)).center.textContent).toBe('42');
  });

  it('hidden from screen readers', () => {
    for (const state of STATE_NAMES) {
      const ring = draw(ALL[state]);
      expect(ring.getAttribute('aria-hidden'), state).toBe('true');
      // The whole ring: the count is inside the hidden box.
      expect(ring.textContent, state).toBe(EXPECTED[state].count);
    }
  });

  it('never smaller than 96', () => {
    expect(size.deadlineRingMin).toBe(96);
    // React reports the throw on the console as well; the case reads the throw itself.
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => draw({ daysLeft: 12, size: 80 })).toThrow(/never smaller/);
    expect(() => draw({ daysLeft: 12, size: 95 })).toThrow(/never smaller/);
    errors.mockRestore();
    expect(() => draw({ daysLeft: 12, size: 96 })).not.toThrow();
  });

  it('the arc draws once per item', () => {
    vi.useFakeTimers();
    clearOncePerItem();
    const { arc } = partsOf(draw(STATES.withMotion));
    // It starts with nothing drawn, waits, then runs to its value and stays.
    expect(shareOf(arc)).toBe(0);
    act(() => {
      vi.advanceTimersByTime(motion.duration.ringFillDelay + motion.duration.ringFill / 2);
    });
    expect(shareOf(arc)).toBeGreaterThan(0);
    expect(shareOf(arc)).toBeLessThan(EXPECTED.withMotion.lit / 30);
    act(() => {
      vi.advanceTimersByTime(motion.duration.ringFill + FRAME_SLACK_MS);
    });
    expect(shareOf(arc)).toBeCloseTo(EXPECTED.withMotion.lit / 30);
    // The same item again is drawn at its value at once.
    expect(shareOf(partsOf(draw(STATES.withMotion)).arc)).toBeCloseTo(EXPECTED.withMotion.lit / 30);
    // A ring without a key never plays.
    clearOncePerItem();
    expect(shareOf(partsOf(draw(STATES.twelve)).arc)).toBeCloseTo(EXPECTED.twelve.lit / 30);
  });
});
