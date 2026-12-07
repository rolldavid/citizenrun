import { cleanup, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { size, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { UploadProgress } from './upload-progress';
import type { UploadProgressProps } from './upload-progress';
import { GROUND, PREVIEW, STATES } from './upload-progress.fixtures';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// A bar loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a bar loads no asset');
  },
}));

type StateName = keyof typeof STATES;

const STATE_NAMES = ['starting', 'midway', 'preparingVideo', 'almostDone', 'longText'] as const;

const ALL: Readonly<Record<StateName, UploadProgressProps>> = STATES;

type Drawn = {
  /** The bar, as a screen reader meets it. */
  bar: HTMLElement;
  /** The part of the bar that is filled. */
  fill: HTMLElement;
  /** The sentence under the bar. */
  words: HTMLElement;
};

/** Renders one block, in place of whatever was drawn before. */
function draw(props: UploadProgressProps, options: RenderWithProvidersOptions = {}): Drawn {
  cleanup();
  renderWithProviders(<UploadProgress {...props} />, options);
  const bar = screen.getByRole('progressbar');
  // The track holds the fill.
  const fill = bar.firstElementChild?.firstElementChild;
  if (!(fill instanceof HTMLElement)) {
    throw new Error('the bar has no fill');
  }
  return { bar, fill, words: screen.getByText(props.text) };
}

/** The share of the bar a state fills, in hundredths. */
function shareOf(props: UploadProgressProps): number {
  return Math.min(props.value / props.max, 1) * 100;
}

/** A width the page wrote, as the number of hundredths it is. */
function hundredths(fill: HTMLElement): number {
  expect(fill.style.width).toMatch(/^[0-9.]+%$/);
  return Number.parseFloat(fill.style.width);
}

describe('UploadProgress', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const props = ALL[state];
          const { bar, fill, words } = draw(props, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          // The bar is filled to its share, on a track as high as a progress bar.
          expect(hundredths(fill), name).toBeCloseTo(shareOf(props), 3);
          expect(fill.parentElement?.style.height, name).toBe(`${String(size.progress)}px`);
          // The sentence stands under it in caption, a step away, with a step below.
          expect(words.style.fontFamily, name).toBe(typography.caption.style.fontFamily);
          const holder = words.parentElement;
          expect(holder?.style.paddingTop, name).toBe(`${String(space.x2)}px`);
          expect(holder?.style.paddingBottom, name).toBe(`${String(space.x2)}px`);
          // The bar comes first: it sits right under the app bar.
          expect(bar.compareDocumentPosition(words) & Node.DOCUMENT_POSITION_FOLLOWING, name).toBe(
            Node.DOCUMENT_POSITION_FOLLOWING,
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

  it('the fixtures hold the five states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(STATES.starting).toEqual({ value: 0, max: 30_000_000, text: 'Uploading 1 of 3' });
    expect(STATES.midway).toEqual({ value: 14_000_000, max: 30_000_000, text: 'Uploading 2 of 3' });
    expect(STATES.preparingVideo).toEqual({ value: 0.4, max: 1, text: 'Preparing your video…' });
    expect(STATES.almostDone).toMatchObject({ value: 29_900_000, max: 30_000_000 });
    expect(STATES.longText.text).toHaveLength(120);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      const { bar, words } = draw(props);
      // One progress bar, named by the sentence, with its value.
      expect(screen.getAllByRole('progressbar'), state).toHaveLength(1);
      expect(bar.getAttribute('aria-label'), state).toBe(props.text);
      expect(bar.getAttribute('aria-valuenow'), state).toBe(String(props.value));
      expect(bar.getAttribute('aria-valuemax'), state).toBe(String(props.max));
      // The sentence under it is for the eye: a screen reader hears it once, from the bar.
      expect(words.closest('[aria-hidden="true"]'), state).not.toBeNull();
    }
  });

  it('has a testID', () => {
    // Nothing in it can be pressed, so nothing in it needs an id.
    for (const state of STATE_NAMES) {
      draw(ALL[state]);
      expect(
        document.querySelectorAll('button, a, input, [role="button"], [role="link"], [tabindex]'),
        state,
      ).toHaveLength(0);
    }
  });

  it('respects reduced motion', () => {
    // The fill stands at its value, with reduced motion or without: nothing grows and nothing fades.
    for (const reducedMotion of [true, false]) {
      const { bar, fill } = draw(STATES.midway, { reducedMotion });
      expect(hundredths(fill)).toBeCloseTo(shareOf(STATES.midway), 3);
      for (const part of [bar, ...bar.querySelectorAll<HTMLElement>('*')]) {
        expect(part.style.transform).toBe('');
        expect(part.style.transition).toBe('');
        expect(part.style.animationName).toBe('');
      }
    }
  });

  it('moves only as its value does', () => {
    cleanup();
    const view = renderWithProviders(<UploadProgress {...STATES.starting} />);
    const fillOf = (): string | undefined => {
      const fill = screen.getByRole('progressbar').firstElementChild?.firstElementChild;
      return fill instanceof HTMLElement ? fill.style.width : undefined;
    };
    expect(fillOf()).toBe('0%');
    view.rerender(<UploadProgress {...STATES.starting} value={15_000_000} />);
    expect(fillOf()).toBe('50%');
    // More than all of it is all of it.
    view.rerender(<UploadProgress {...STATES.starting} value={45_000_000} />);
    expect(fillOf()).toBe('100%');
  });

  it('never blocks and never counts', () => {
    for (const state of STATE_NAMES) {
      const { bar, words } = draw(ALL[state]);
      const root = bar.parentElement;
      // No layer over the page: the block is in the flow, and nothing in it takes the pointer away.
      for (const part of [root, ...(root?.querySelectorAll<HTMLElement>('*') ?? [])]) {
        expect(part?.style.position === 'fixed', state).toBe(false);
        expect(part?.getAttribute('role'), state).not.toBe('dialog');
        expect(part?.getAttribute('aria-modal'), state).toBeNull();
      }
      expect(root?.style.position ?? '', state).not.toBe('absolute');
      // No percentage, in the sentence or anywhere else that is read.
      expect(root?.textContent ?? '', state).toBe(words.textContent);
      expect(root?.textContent ?? '', state).not.toContain('%');
    }
  });
});
