import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { motion } from '@/ui/motion';
import { color, size, space, z } from '@/ui/tokens';

import { FIXTURE_CHROME_STRINGS } from './__fixtures__/feed-chrome';
import { NewPostsPill } from './new-posts-pill';
import type { NewPostsPillProps } from './new-posts-pill';
import { GROUND, PREVIEW, STATES } from './new-posts-pill.fixtures';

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

const STATE_NAMES = ['visible', 'hidden'] as const;

const ALL: Readonly<Record<StateName, NewPostsPillProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const A_FRAME_MS = 40;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders one pill, in place of whatever was drawn before, and gives back what it drew. */
function draw(props: NewPostsPillProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  return renderWithProviders(<NewPostsPill {...props} />, options).container;
}

/** The row the pill stands in: the region a screen reader hears. */
function regionOf(container: HTMLElement): HTMLElement {
  const region = container.querySelector<HTMLElement>('[role="status"]');
  if (region === null) {
    throw new Error('no pill was drawn');
  }
  return region;
}

/** The part that rises: what holds the button inside the region. */
function riserOf(container: HTMLElement): HTMLElement {
  const riser = regionOf(container).firstElementChild;
  if (!(riser instanceof HTMLElement)) {
    throw new Error('the region holds nothing');
  }
  return riser;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('NewPostsPill', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const props = ALL[state];
          const container = draw(props, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          if (props.visible) {
            expect(screen.getByTestId(props.testID).textContent, name).toBe(props.label);
          } else {
            expect(container.textContent, name).toBe('');
          }
        }
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the two states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(STATES.visible).toMatchObject({
      label: FIXTURE_CHROME_STRINGS.newPosts,
      visible: true,
      testID: 'gallery.new-posts-pill-visible',
    });
    expect(STATES.hidden).toMatchObject({
      visible: false,
      testID: 'gallery.new-posts-pill-hidden',
    });
    // The label is words alone: never a count.
    expect(STATES.visible.label).toBe('New posts');
    expect(STATES.visible.label).not.toMatch(/\d/);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    draw(STATES.visible);
    const button = screen.getByRole('button', { name: 'New posts' });
    expect(button.getAttribute('data-testid')).toBe(STATES.visible.testID);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    // The arrow says nothing by itself.
    expect(button.querySelector('svg')?.closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it('has a testID', () => {
    draw(STATES.visible);
    expect(STATES.visible.testID).toMatch(TEST_ID);
    const ids = [...document.querySelectorAll('[data-testid]')].map((part) =>
      part.getAttribute('data-testid'),
    );
    expect(ids).toEqual([STATES.visible.testID]);
    draw(STATES.hidden);
    expect(document.querySelector('[data-testid]')).toBeNull();
  });

  it('respects reduced motion', () => {
    vi.useFakeTimers();
    // With motion reduced the pill only fades in: it never moves.
    const riser = riserOf(draw(STATES.visible, { reducedMotion: true }));
    expect(riser.style.opacity).toBe('0');
    expect(riser.style.transform).toBe('');
    act(() => {
      vi.advanceTimersByTime(A_FRAME_MS);
    });
    expect(riser.style.opacity).toBe('1');
    expect(riser.style.transform).toBe('');
    for (const part of riser.querySelectorAll<HTMLElement>('*')) {
      expect(part.style.animationName).toBe('');
    }
  });

  it('rises in once when it appears', () => {
    vi.useFakeTimers();
    const riser = riserOf(draw(STATES.visible));
    // The first frame is the start of the rise: transparent, 8 points low.
    expect(riser.style.opacity).toBe('0');
    expect(riser.style.transform).toBe(`translateY(${String(motion.distance.riseIncoming)}px)`);
    expect(motion.distance.riseIncoming).toBe(8);
    act(() => {
      vi.advanceTimersByTime(A_FRAME_MS);
    });
    expect(riser.style.opacity).toBe('1');
    expect(riser.style.transform).toBe('translateY(0px)');
    // It stays where it landed: nothing loops.
    act(() => {
      vi.advanceTimersByTime(motion.duration.toastHold);
    });
    expect(riser.style.opacity).toBe('1');
    expect(riser.style.transform).toBe('translateY(0px)');
  });

  it('renders nothing while hidden', () => {
    const container = draw(STATES.hidden);
    expect(container.querySelector('[role="status"]')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText(STATES.hidden.label)).toBeNull();
    expect(container.textContent).toBe('');
  });

  it('is a primary button with the send icon that calls onPress', () => {
    for (const theme of ['light', 'dark'] as const) {
      const onPress = vi.fn();
      draw({ ...STATES.visible, onPress }, { theme });
      const button = screen.getByTestId(STATES.visible.testID);
      // The small brand button: 36 high, with the arrow before its label.
      const box = button.querySelector<HTMLElement>('[style*="min-height"]');
      expect(box?.style.backgroundColor, theme).toBe(written(color[theme].brand));
      expect(box?.style.minHeight, theme).toBe(`${String(size.buttonSmall)}px`);
      const icon = button.querySelector('svg');
      const words = screen.getByText('New posts');
      expect(icon, theme).not.toBeNull();
      expect(
        (icon as Element).compareDocumentPosition(words) & Node.DOCUMENT_POSITION_FOLLOWING,
        theme,
      ).not.toBe(0);
      expect(words.style.color, theme).toBe(written(color[theme].onBrand));
      fireEvent.click(button);
      expect(onPress, theme).toHaveBeenCalledTimes(1);
    }
  });

  it('is announced politely', () => {
    const region = regionOf(draw(STATES.visible));
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(region.contains(screen.getByTestId(STATES.visible.testID))).toBe(true);
    expect(region.textContent).toBe('New posts');
  });

  it('stands at the middle of the top of what holds it, over the feed', () => {
    const region = regionOf(draw(STATES.visible));
    expect(region.style.position).toBe('absolute');
    expect(region.style.top).toBe(`${String(space.x2)}px`);
    expect(region.style.left).toBe('0px');
    expect(region.style.right).toBe('0px');
    expect(region.style.alignItems).toBe('center');
    expect(region.style.zIndex).toBe(String(z.sticky));
    // The row is no control: the button in it is the only thing that takes a press.
    expect(region.getAttribute('tabindex')).toBeNull();
    expect(region.querySelectorAll('[role="button"]')).toHaveLength(1);
  });
});
