import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { clearOncePerItem, motion } from '@/ui/motion';
import { color, gradient, size } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { ProgressRing } from './progress-ring';
import type { ProgressRingProps } from './progress-ring';
import { GROUND, PREVIEW, STATES } from './progress-ring.fixtures';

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

const STATE_NAMES = ['twoOfFive', 'none', 'all', 'noCentre', 'small', 'withMotion'] as const;

const ALL: Readonly<Record<StateName, ProgressRingProps>> = STATES;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders one ring, in place of whatever was drawn before, and gives back its one element. */
function draw(props: ProgressRingProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<ProgressRing {...props} />, options);
  return screen.getByRole('progressbar');
}

/** The share of the circle a ring's arc covers, read from its stroke; nothing where it is clear. */
function shareOf(ring: HTMLElement): number {
  const arc = ring.querySelectorAll('circle')[1];
  if (arc === undefined || arc.getAttribute('stroke-opacity') === '0') {
    return 0;
  }
  const around = Number(arc.getAttribute('stroke-dasharray'));
  return 1 - Number(arc.getAttribute('stroke-dashoffset')) / around;
}

afterEach(() => {
  vi.useRealTimers();
  clearOncePerItem();
});

describe('ProgressRing', () => {
  it('renders every state in both themes', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const props = ALL[state];
          const ring = draw(props, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          const side = props.size ?? size.ring.feature;
          // A square box that the text size does not change.
          expect(ring.style.width, name).toBe(`${String(side)}px`);
          expect(ring.style.height, name).toBe(`${String(side)}px`);
          // A whole circle of the track color, its stroke a share of the diameter.
          const [track, arc] = [...ring.querySelectorAll('circle')];
          expect(track?.getAttribute('stroke'), name).toBe(color[theme].track);
          expect(Number(track?.getAttribute('stroke-width')), name).toBeCloseTo(
            size.ring.strokeShare * side,
          );
          if (props.value === 0) {
            // Nothing done: the track alone.
            expect(arc, name).toBeUndefined();
          } else {
            // One arc of the ring gradient with round ends, from twelve o'clock clockwise.
            expect(arc?.getAttribute('stroke'), name).toMatch(/^url\(#/);
            expect(arc?.getAttribute('stroke-linecap'), name).toBe('round');
            expect(arc?.getAttribute('transform'), name).toBe(
              `rotate(-90 ${String(side / 2)} ${String(side / 2)})`,
            );
            if (props.itemKey === undefined) {
              expect(shareOf(ring), name).toBeCloseTo(props.value / props.max);
            }
          }
          const stops = [...ring.querySelectorAll('stop')].map((stop) =>
            stop.getAttribute('stop-color'),
          );
          expect(stops, name).toEqual(gradient[theme].ring.stops.map(([stop]) => stop));
          // Never Run red in the arc.
          expect(stops, name).not.toContain(color[theme].accent);
          // The middle: the figure over its words, or nothing.
          expect(ring.textContent, name).toBe(
            props.centre === null ? '' : `${props.centre.figure}${props.centre.words}`,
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

  it('the fixtures hold the six states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(STATES.withMotion.itemKey).toBe('fixture-progress-ring');
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      const ring = draw(props);
      // One element: a progress bar named by its caller, with the value.
      expect(screen.getAllByRole('progressbar'), state).toHaveLength(1);
      expect(ring.getAttribute('aria-label'), state).toBe(props.accessibilityLabel);
      expect(ring.getAttribute('aria-valuemin'), state).toBe('0');
      expect(ring.getAttribute('aria-valuemax'), state).toBe(String(props.max));
      expect(ring.getAttribute('aria-valuenow'), state).toBe(String(props.value));
      // The drawing and the words in it are hidden: the name says them.
      const hidden = ring.firstElementChild;
      expect(hidden?.getAttribute('aria-hidden'), state).toBe('true');
      expect(hidden?.querySelector('svg'), state).not.toBeNull();
      expect(ring.querySelectorAll('[role], [aria-label], [tabindex]'), state).toHaveLength(0);
    }
  });

  it('has a testID', () => {
    expect(draw(STATES.twoOfFive).getAttribute('data-testid')).toBe(
      'gallery.progress-ring-two-of-five',
    );
    // Without one it carries none.
    draw(STATES.none);
    expect(document.querySelectorAll('[data-testid]')).toHaveLength(0);
  });

  it('the figure in the middle is the title numeral over a caption, set at once', () => {
    const ring = draw(STATES.twoOfFive);
    const figure = screen.getByText('2 of 5');
    const words = screen.getByText('steps done');
    expect(figure.style.fontFamily).toContain(String(typography.numeralTitle.style.fontFamily));
    expect(figure.style.fontVariant).toBe('tabular-nums');
    expect(figure.style.color).toBe(written(color.light.text));
    expect(words.style.fontFamily).toContain(String(typography.caption.style.fontFamily));
    expect(words.style.color).toBe(written(color.light.textSecondary));
    // No percentage, and nothing that counts.
    expect(ring.textContent).not.toContain('%');
    expect(figure.style.transform).toBe('');
    expect(figure.style.opacity).toBe('');
  });

  it('the arc is the share of the whole, and never more than the circle', () => {
    const share = (value: number, max: number): number =>
      shareOf(draw({ value, max, centre: null, accessibilityLabel: 'Progress' }));
    expect(share(2, 5)).toBeCloseTo(0.4);
    expect(share(5, 5)).toBeCloseTo(1);
    expect(share(9, 5)).toBeCloseTo(1);
    expect(share(0, 5)).toBe(0);
    expect(share(-2, 5)).toBe(0);
    // A whole of nothing fills nothing, never a division by nothing.
    expect(share(3, 0)).toBe(0);
  });

  it('respects reduced motion', () => {
    vi.useFakeTimers();
    // Seen for the first time under reduced motion, the arc stands at its value at once.
    clearOncePerItem();
    const still = draw(STATES.withMotion, { reducedMotion: true });
    expect(shareOf(still)).toBeCloseTo(0.4);
    act(() => {
      vi.advanceTimersByTime(motion.duration.ringFillDelay + motion.duration.ringFill);
    });
    expect(shareOf(still)).toBeCloseTo(0.4);
    for (const part of still.querySelectorAll<HTMLElement>('div')) {
      expect(part.style.animationName).toBe('');
      expect(part.style.transform).toBe('');
    }
  });

  it('the arc draws once per item', () => {
    vi.useFakeTimers();
    clearOncePerItem();
    const first = draw(STATES.withMotion);
    // It starts with nothing drawn, waits, then runs to its value and stays.
    expect(shareOf(first)).toBe(0);
    act(() => {
      vi.advanceTimersByTime(motion.duration.ringFillDelay + motion.duration.ringFill / 2);
    });
    expect(shareOf(first)).toBeGreaterThan(0);
    expect(shareOf(first)).toBeLessThan(0.4);
    act(() => {
      vi.advanceTimersByTime(motion.duration.ringFill + 40);
    });
    expect(shareOf(first)).toBeCloseTo(0.4);
    // The same item again is drawn at its value at once, and a ring without a key never plays.
    expect(shareOf(draw(STATES.withMotion))).toBeCloseTo(0.4);
    clearOncePerItem();
    expect(shareOf(draw(STATES.twoOfFive))).toBeCloseTo(0.4);
  });
});
