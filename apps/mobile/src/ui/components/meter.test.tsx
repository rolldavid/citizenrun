import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { clearOncePerItem, motion } from '@/ui/motion';
import { color, gradient, radius, size } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { Meter } from './meter';
import type { MeterProps } from './meter';
import { GROUND, PREVIEW, STATES } from './meter.fixtures';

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

const STATE_NAMES = [
  'feedKnown',
  'unknown',
  'about',
  'feedZero',
  'feedFull',
  'pageKnown',
  'pageExpanded',
  'pageUnknown',
  'withMotion',
  'pageEase',
  'pageEaseLow',
  'pageImpactHigh',
  'pageImpactNone',
  'pageImpactExpanded',
  'feedEaseScored',
  'feedImpactScored',
  'pageAveraged',
] as const;

const ALL: Readonly<Record<StateName, MeterProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const UNKNOWN = 'not known yet';
const CHEVRON_RIGHT = 'M9.500 5l7 7-7 7';
const CHEVRON_DOWN = 'M5 9.500l7 7 7-7';
/** Two frames: a timed run lands on the first frame at or after its end. */
const FRAME_SLACK_MS = 40;

/** The tenths of the bar each state fills and the name a screen reader hears. */
const EXPECTED: Readonly<Record<StateName, { lit: number; label: string }>> = {
  feedKnown: { lit: 7, label: 'Ease: Easier than most. 7 of 10.' },
  unknown: { lit: 0, label: 'Ease: not known yet. 0 of 10.' },
  about: { lit: 7, label: 'Ease: About: easier than most. 7 of 10.' },
  feedZero: { lit: 0, label: 'Ease: Harder than most. 0 of 10.' },
  feedFull: { lit: 10, label: 'Ease: Easier than most. 10 of 10.' },
  pageKnown: { lit: 5, label: 'Impact: Medium on Property taxes. 5 of 10.' },
  pageExpanded: { lit: 5, label: 'Impact: Medium on Property taxes. 5 of 10.' },
  pageUnknown: { lit: 0, label: 'Impact: not known yet. 0 of 10.' },
  withMotion: { lit: 7, label: 'Ease: Easier than most. 7 of 10.' },
  pageEase: { lit: 7, label: 'Ease: Easier than most. 7 of 10.' },
  pageEaseLow: { lit: 7, label: 'Ease: About: easier than most. 7 of 10.' },
  pageImpactHigh: { lit: 6, label: 'Impact: High on Property taxes. 6 of 10.' },
  pageImpactNone: { lit: 0, label: 'Impact: Does not touch your issues. 0 of 10.' },
  pageImpactExpanded: { lit: 6, label: 'Impact: High on Property taxes. 6 of 10.' },
  feedEaseScored: { lit: 7, label: 'Ease: Easier than most. 7 of 10.' },
  feedImpactScored: { lit: 5, label: 'Impact: Medium on Rent. 5 of 10.' },
  pageAveraged: { lit: 5, label: 'Ease: Average to win. 5 of 10.' },
};

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one meter, in place of whatever was drawn before, and gives back its target. */
function draw(props: MeterProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<Meter {...props} />, options);
  return screen.getByTestId(props.testID);
}

/** The bar of a meter: its round track and the fill inside it. */
function barOf(meter: HTMLElement): { track: HTMLElement; fill: HTMLElement } {
  const track = [...meter.querySelectorAll<HTMLElement>('*')].find(
    (part) => part.style.borderRadius === '9999px' && part.style.overflow === 'hidden',
  );
  const fill = track?.firstElementChild;
  if (track === undefined || !(fill instanceof HTMLElement)) {
    throw new Error('the meter draws no bar');
  }
  return { track, fill };
}

/** The tenths of the bar that are filled, read from the fill's width. */
function tenthsOf(meter: HTMLElement): number {
  return parseFloat(barOf(meter).fill.style.width) / 10;
}

/** How many tenths of the bar a meter with this score fills. */
function litFor(score: number | null, form: MeterProps['form']): number {
  const meter = draw({
    form,
    name: 'Ease',
    score,
    phrase: score === null ? null : 'Easier than most',
    onPress: () => undefined,
    testID: 'fixture.meter',
  });
  return tenthsOf(meter);
}

afterEach(() => {
  vi.useRealTimers();
  clearOncePerItem();
});

describe('Meter', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const props = ALL[state];
          const meter = draw(props, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          // One round bar of the track color, filled from the left to the score's tenth with the
          // meter gradient: never a flat brand fill.
          const { track, fill } = barOf(meter);
          const height = props.form === 'feed' ? size.meter.feed : size.meter.page;
          expect(track.style.height, name).toBe(`${String(height)}px`);
          expect(track.style.backgroundColor, name).toBe(written(color[theme].track));
          expect(track.style.borderWidth, name).toBe('');
          expect(tenthsOf(meter), name).toBeCloseTo(EXPECTED[state].lit);
          expect(fill.style.borderRadius, name).toBe('9999px');
          expect(fill.style.backgroundColor, name).toBe('');
          const paint = fill.firstElementChild as HTMLElement;
          expect(paint.getAttribute('aria-hidden'), name).toBe('true');
          expect(paint.style.backgroundColor, name).toBe(
            written(gradient[theme].meter.stops[0]?.[0] ?? ''),
          );
          // A feed meter is a tile of the page's ground, a page meter a card of its own.
          const box = track.parentElement as HTMLElement;
          expect(box.style.borderRadius, name).toBe(
            `${String(props.form === 'feed' ? radius.row : radius.card)}px`,
          );
          expect(box.style.backgroundColor, name).toBe(
            written(props.form === 'feed' ? color[theme].bg : color[theme].surface),
          );
          // The name in eyebrow capitals, the phrase in words; no numeral anywhere.
          const title = within(meter).getByText(props.name);
          expect(title.style.fontFamily, name).toBe('PlusJakartaSans-Bold');
          expect(title.style.textTransform, name).toBe('uppercase');
          expect(title.style.color, name).toBe(written(color[theme].textSecondary));
          const phrase = within(meter).getByText(props.phrase ?? UNKNOWN);
          expect(phrase.style.fontFamily, name).toContain(
            String(typography.label.style.fontFamily),
          );
          expect(parseFloat(phrase.style.fontSize), name).toBeCloseTo(
            (typography.label.style.fontSize ?? 0) * scale,
          );
          expect(phrase.style.color, name).toBe(written(color[theme].text));
          expect(meter.textContent, name).not.toMatch(/\d/);
        }
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the seventeen states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.meter-${kebab(state)}`);
    }
    expect(STATES.feedKnown).toMatchObject({ form: 'feed', name: 'Ease', score: 72 });
    expect(STATES.unknown).toMatchObject({ form: 'feed', score: null, phrase: null });
    expect(STATES.about.phrase).toBe('About: easier than most');
    expect(STATES.feedZero.score).toBe(0);
    expect(STATES.feedFull.score).toBe(100);
    expect(STATES.pageKnown).toMatchObject({ form: 'page', name: 'Impact', score: 45 });
    expect(STATES.pageExpanded.expanded).toBe(true);
    expect(STATES.pageUnknown).toMatchObject({ form: 'page', score: null, phrase: null });
    expect(STATES.withMotion.itemKey).toBe('fixture-meter');
    // The scored states of the office page and the feed.
    expect(STATES.pageEase).toMatchObject({ form: 'page', name: 'Ease', score: 72 });
    expect(STATES.pageEase.phrase).toBe('Easier than most');
    expect(STATES.pageEaseLow).toMatchObject({ form: 'page', score: 72 });
    expect(STATES.pageEaseLow.phrase).toBe('About: easier than most');
    expect(STATES.pageImpactHigh).toMatchObject({ form: 'page', name: 'Impact', score: 64 });
    expect(STATES.pageImpactNone).toMatchObject({ form: 'page', name: 'Impact', score: 0 });
    expect(STATES.pageImpactNone.phrase).toBe('Does not touch your issues');
    expect(STATES.pageImpactExpanded).toEqual({
      ...STATES.pageImpactHigh,
      expanded: true,
      testID: 'gallery.meter-page-impact-expanded',
    });
    expect(STATES.feedEaseScored).toMatchObject({ form: 'feed', name: 'Ease', score: 72 });
    expect(STATES.feedImpactScored).toMatchObject({ form: 'feed', name: 'Impact', score: 45 });
    expect(STATES.feedImpactScored.phrase).toBe('Medium on Rent');
    expect(STATES.pageAveraged).toMatchObject({ form: 'page', name: 'Ease', score: 50 });
    expect(STATES.pageAveraged.phrase).toBe('Average to win');
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const meter = draw(ALL[state]);
      // The whole meter is one target with one name.
      expect(screen.getAllByRole('button'), state).toEqual([meter]);
      expect(meter.getAttribute('aria-label'), state).toBe(EXPECTED[state].label);
      // At least as high as the smallest target.
      expect(
        [meter, ...meter.querySelectorAll<HTMLElement>('*')].some(
          (part) => part.style.minHeight === `${String(size.target)}px`,
        ),
        state,
      ).toBe(true);
    }
    const onPress = vi.fn();
    const pressed = draw({ ...STATES.feedKnown, onPress });
    fireEvent.click(pressed);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const meter = draw(ALL[state]);
      expect(meter.getAttribute('data-testid'), state).toMatch(TEST_ID);
      expect(document.querySelectorAll('[data-testid]'), state).toHaveLength(1);
    }
  });

  it('respects reduced motion', () => {
    vi.useFakeTimers();
    // A meter that is not seen for the first time is still, with reduced motion or without.
    for (const reducedMotion of [true, false]) {
      for (const state of STATE_NAMES) {
        if (state === 'withMotion') continue;
        const meter = draw(ALL[state], { reducedMotion });
        for (const part of meter.querySelectorAll<HTMLElement>('*')) {
          expect(part.style.transition, state).toBe('');
          expect(part.style.animationName, state).toBe('');
          expect(part.style.opacity, state).toBe('');
        }
        expect(barOf(meter).fill.style.transform, state).toBe('');
        expect(tenthsOf(meter), state).toBeCloseTo(EXPECTED[state].lit);
      }
    }
    // Seen for the first time under reduced motion, the bar stands at its value at once.
    clearOncePerItem();
    const reduced = draw(STATES.withMotion, { reducedMotion: true });
    expect(tenthsOf(reduced)).toBeCloseTo(EXPECTED.withMotion.lit);
    expect(barOf(reduced).fill.style.transform).toBe('scaleX(1)');
    act(() => {
      vi.advanceTimersByTime(motion.duration.meterFillDelay + motion.duration.meterFill);
    });
    expect(barOf(reduced).fill.style.transform).toBe('scaleX(1)');
  });

  it('shows not known yet', () => {
    for (const theme of ['light', 'dark'] as const) {
      for (const state of ['unknown', 'pageUnknown'] as const) {
        const meter = draw(ALL[state], { theme });
        const name = `${state} ${theme}`;
        // The words, at full contrast, over the empty track: nothing is faded or dashed.
        const words = within(meter).getByText(UNKNOWN);
        expect(words.style.color, name).toBe(written(color[theme].text));
        expect(words.style.opacity, name).toBe('');
        expect(tenthsOf(meter), name).toBe(0);
        expect(barOf(meter).track.style.backgroundColor, name).toBe(written(color[theme].track));
        expect(meter.getAttribute('aria-label'), name).toBe(EXPECTED[state].label);
      }
    }
    // A phrase without a score is never shown as if the score were known.
    const meter = draw({ ...STATES.unknown, phrase: 'Easier than most' });
    expect(within(meter).getByText(UNKNOWN)).toBeDefined();
    expect(within(meter).queryByText('Easier than most')).toBeNull();
  });

  it('the bar fills to the tenth of the score', () => {
    for (const form of ['feed', 'page'] as const) {
      expect(litFor(72, form), form).toBe(7);
      expect(litFor(45, form), form).toBe(5);
      expect(litFor(0, form), form).toBe(0);
      expect(litFor(100, form), form).toBe(10);
      expect(litFor(null, form), form).toBe(0);
    }
    // A tenth of the score, half rounding away from zero, and never off either end of the scale.
    expect(litFor(44, 'feed')).toBe(4);
    expect(litFor(4, 'feed')).toBe(0);
    expect(litFor(5, 'feed')).toBe(1);
    expect(litFor(94.9, 'feed')).toBe(9);
    expect(litFor(95, 'feed')).toBe(10);
    expect(litFor(250, 'feed')).toBe(10);
    expect(litFor(-20, 'feed')).toBe(0);
    // The fill is the first thing in the track: the bar fills from the left.
    const { track, fill } = barOf(draw(STATES.pageKnown));
    expect(track.firstElementChild).toBe(fill);
    expect(fill.style.width).toBe('50%');
  });

  it('name, phrase and count are the label', () => {
    expect(draw(STATES.feedKnown).getAttribute('aria-label')).toBe(
      'Ease: Easier than most. 7 of 10.',
    );
    expect(draw(STATES.pageKnown).getAttribute('aria-label')).toBe(
      'Impact: Medium on Property taxes. 5 of 10.',
    );
    // Low confidence changes the phrase alone: the count is the same.
    expect(draw(STATES.about).getAttribute('aria-label')).toBe(
      'Ease: About: easier than most. 7 of 10.',
    );
  });

  it('unknown says not known yet', () => {
    const meter = draw(STATES.unknown);
    // The whole track shows, with nothing filled.
    expect(tenthsOf(meter)).toBe(0);
    expect(barOf(meter).track.style.backgroundColor).toBe(written(color.light.track));
    expect(within(meter).getByText(UNKNOWN)).toBeDefined();
    expect(meter.textContent).toBe(`Ease ${UNKNOWN}`);
  });

  it('the name and the phrase read as separate words, in the order of its label', () => {
    // The words of a text: letters and digits, apart at anything else.
    const words = (text: string | null): string[] =>
      (text ?? '')
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((word) => word !== '');
    for (const [state, props] of Object.entries(ALL)) {
      const meter = draw(props);
      const phrase = props.score === null || props.phrase === null ? UNKNOWN : props.phrase;
      expect(meter.textContent, state).toBe(`${props.name} ${phrase}`);
      // The label holds the words the meter shows, one after another, then the count.
      const shown = words(meter.textContent);
      const label = words(meter.getAttribute('aria-label'));
      expect(label.slice(0, shown.length), state).toEqual(shown);
      expect(label.slice(shown.length), state).toEqual([String(tenthsOf(meter)), 'of', '10']);
      // The space is out of the meter's layout and hidden from a screen reader.
      const spaces = [...meter.querySelectorAll<HTMLElement>('[aria-hidden="true"]')].filter(
        (part) => part.textContent === ' ',
      );
      expect(spaces, state).toHaveLength(1);
      expect(spaces[0]?.parentElement?.style.position, state).toBe('absolute');
    }
  });

  it('page form expands', () => {
    const expanded = draw(STATES.pageExpanded);
    expect(expanded.getAttribute('aria-expanded')).toBe('true');
    expect(expanded.querySelector('path')?.getAttribute('d')).toBe(CHEVRON_DOWN);
    expect(expanded.querySelectorAll('path')).toHaveLength(1);

    const closed = draw(STATES.pageKnown);
    expect(closed.getAttribute('aria-expanded')).toBe('false');
    expect(closed.querySelector('path')?.getAttribute('d')).toBe(CHEVRON_RIGHT);

    // The feed form opens a page: it has nothing to expand.
    const feed = draw(STATES.feedKnown);
    expect(feed.getAttribute('aria-expanded')).toBeNull();
    expect(feed.querySelector('path')?.getAttribute('d')).toBe(CHEVRON_RIGHT);

    const onPress = vi.fn();
    fireEvent.click(draw({ ...STATES.pageKnown, onPress }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('the bar fills once per item', () => {
    vi.useFakeTimers();
    clearOncePerItem();
    const first = barOf(draw(STATES.withMotion)).fill;
    const lit = EXPECTED.withMotion.lit;
    // Its width is its value from the first frame: it grows by scale from its left edge.
    expect(parseFloat(first.style.width)).toBeCloseTo(lit * 10);
    expect(first.style.transform).toBe('scaleX(0)');
    expect(first.style.transformOrigin).toBe('left center');
    act(() => {
      vi.advanceTimersByTime(motion.duration.meterFillDelay + FRAME_SLACK_MS);
    });
    act(() => {
      vi.advanceTimersByTime(motion.duration.meterFill + FRAME_SLACK_MS);
    });
    expect(first.style.transform).toBe('scaleX(1)');

    // The same item again is drawn at its value at once.
    const second = draw(STATES.withMotion);
    expect(barOf(second).fill.style.transform).toBe('');
    expect(tenthsOf(second)).toBeCloseTo(lit);

    // A meter with nothing filled plays nothing and does not use the item's one play up.
    clearOncePerItem();
    expect(barOf(draw({ ...STATES.unknown, itemKey: 'fixture-meter' })).fill.style.transform).toBe(
      '',
    );
    expect(barOf(draw(STATES.withMotion)).fill.style.transform).toBe('scaleX(0)');
  });

  it('scored pips', () => {
    // Lit tenths are the score's tenth, rounded: no numeral is drawn, the phrase says it in words.
    const lit: readonly [StateName, number][] = [
      ['pageEase', 7],
      ['pageImpactHigh', 6],
      ['pageImpactNone', 0],
      ['pageAveraged', 5],
      ['feedEaseScored', 7],
      ['feedImpactScored', 5],
    ];
    for (const [state, tenths] of lit) {
      const meter = draw(ALL[state]);
      expect(tenthsOf(meter), state).toBeCloseTo(tenths);
      expect(meter.textContent, state).not.toMatch(/\d/);
    }
    // Low confidence changes the phrase alone: the same bar, the phrase drawn as given.
    const low = draw(STATES.pageEaseLow);
    expect(low.getAttribute('aria-label')).toBe('Ease: About: easier than most. 7 of 10.');
    expect(within(low).getByText('About: easier than most')).toBeDefined();
    expect(tenthsOf(low)).toBeCloseTo(tenthsOf(draw(STATES.pageEase)));
  });

  it('expanded page meter', () => {
    const meter = draw(STATES.pageImpactExpanded);
    expect(meter.getAttribute('aria-expanded')).toBe('true');
    expect(meter.querySelector('path')?.getAttribute('d')).toBe(CHEVRON_DOWN);
    expect(meter.getAttribute('aria-label')).toBe('Impact: High on Property taxes. 6 of 10.');
    // The same meter closed points right.
    const closed = draw(STATES.pageImpactHigh);
    expect(closed.getAttribute('aria-expanded')).toBe('false');
    expect(closed.querySelector('path')?.getAttribute('d')).toBe(CHEVRON_RIGHT);
  });
});
