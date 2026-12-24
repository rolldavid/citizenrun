import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { cloneElement, createElement, useEffect, useImperativeHandle } from 'react';
import type { ReactElement, ReactNode, Ref } from 'react';
import type * as ReactNative from 'react-native';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { getI18n } from '@/lib/i18n';
import { linksFake } from '@/test/platform/links';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { motion } from '@/ui/motion';
import { useActiveShortcuts } from '@/ui/shortcuts';
import { color, rule, size, space } from '@/ui/tokens';

import { MediaCarousel } from './media-carousel';
import type { MediaCarouselProps } from './media-carousel';
import { GROUND, PREVIEW, STATES } from './media-carousel.fixtures';
import { MediaBoxContext } from './media-tap-layer';

type ScrollTo = { x: number; y: number; animated: boolean };
type ScrollEvent = { nativeEvent: { contentOffset: { x: number; y: number } } };

// What the page never does in jsdom: lay a box out, scroll a pager, bring a pointer over a box.
// The stand-ins keep the props each View and each pager receives, and every scroll a pager is asked for.
const page = vi.hoisted(() => ({
  views: [] as Record<string, unknown>[],
  pagers: [] as Record<string, unknown>[],
  scrolls: [] as { x: number; y: number; animated: boolean }[],
}));

vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactNative>();
  return {
    ...actual,
    View: (props: ReactNative.ViewProps): ReactElement => {
      page.views.push({ ...props });
      return createElement(actual.View, props);
    },
    ScrollView: (
      props: ReactNative.ScrollViewProps & {
        ref?: Ref<{ scrollTo: (to: ScrollTo) => void }>;
        children?: ReactNode;
      },
    ): ReactElement => {
      page.pagers.push({ ...props });
      useImperativeHandle(props.ref, () => ({
        scrollTo: (to: ScrollTo): void => {
          page.scrolls.push(to);
        },
      }));
      return createElement('div', { 'data-pager': '' }, props.children);
    },
  };
});

// The image library draws nothing in jsdom. The stand-in keeps the props each picture is drawn
// with and every list of addresses that is fetched ahead.
const images = vi.hoisted(() => ({
  props: [] as Record<string, unknown>[],
  prefetched: [] as unknown[],
}));

vi.mock('expo-image', () => {
  const Image = (props: Record<string, unknown>): ReactElement => {
    images.props.push({ ...props });
    return createElement('div', { 'data-photo': props['recyclingKey'] });
  };
  Image.prefetch = (urls: unknown): Promise<boolean> => {
    images.prefetched.push(urls);
    return Promise.resolve(true);
  };
  return { Image };
});

// The router's link hands `href` and the link role to its one child; `useRouter` is what a box
// with an address and a double tap asks for.
vi.mock('expo-router', () => ({
  Link: (props: { href: string; children: ReactElement }): ReactElement =>
    cloneElement(props.children, {
      href: props.href,
      role: 'link',
    } as Record<string, unknown>), // the child's props are not known to the stand-in
  useRouter: (): { push: (href: string) => void } => ({ push: () => undefined }),
}));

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
  'one',
  'three',
  'square',
  'ten',
  'startAtSecond',
  'noBlurhash',
  'prefetching',
] as const;

const ALL: Readonly<Record<StateName, MediaCarouselProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const COMPACT = [360, 740] as const;
const EXPANDED = [1440, 900] as const;
/** The width a box is laid out at. */
const WIDTH = 360;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** The props the carousel's root View received last. */
function rootProps(testID: string): Record<string, unknown> {
  const found = page.views.findLast(
    (each) => each['testID'] === testID && typeof each['onLayout'] === 'function',
  );
  if (found === undefined) {
    throw new Error(`the carousel ${testID} is not drawn`);
  }
  return found;
}

/** Runs one of the root's callbacks, as the page would. */
function run(testID: string, name: 'onPointerEnter' | 'onPointerLeave'): void {
  const callback = rootProps(testID)[name];
  if (typeof callback !== 'function') {
    throw new Error(`the carousel ${testID} has no ${name}`);
  }
  act(() => {
    callback();
  });
}

/**
 * Renders one carousel, in place of whatever was drawn before, and lays its box out `WIDTH` wide,
 * as the page would. Gives back the carousel's root.
 */
function draw(
  props: MediaCarouselProps,
  options: RenderWithProvidersOptions = {},
  wrap: (carousel: ReactElement) => ReactElement = (carousel) => carousel,
): HTMLElement {
  cleanup();
  page.views = [];
  page.pagers = [];
  page.scrolls = [];
  images.props = [];
  renderWithProviders(wrap(<MediaCarousel {...props} />), options);
  const onLayout = rootProps(props.testID)['onLayout'];
  if (typeof onLayout !== 'function') {
    throw new Error(`the carousel ${props.testID} is not laid out`);
  }
  act(() => {
    onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: WIDTH, height: WIDTH * 1.25 } } });
  });
  return screen.getByTestId(props.testID);
}

/** The props the pager received last. */
function pager(): Record<string, unknown> {
  const found = page.pagers.at(-1);
  if (found === undefined) {
    throw new Error('no pager is drawn');
  }
  return found;
}

/** Tells the pager that scrolling reached `x`: a scroll event, or the end of a fling. */
function scroll(name: 'onScroll' | 'onMomentumScrollEnd', x: number): void {
  const callback = pager()[name];
  if (typeof callback !== 'function') {
    throw new Error(`the pager has no ${name}`);
  }
  const event: ScrollEvent = { nativeEvent: { contentOffset: { x, y: 0 } } };
  act(() => {
    callback(event);
  });
}

/** The props the picture under `key` was drawn with last. */
function picture(key: string): Record<string, unknown> {
  const found = images.props.findLast((each) => each['recyclingKey'] === key);
  if (found === undefined) {
    throw new Error(`no picture ${key} is drawn`);
  }
  return found;
}

/** The strip a pager button stands in, which is shown or hidden: the nearest box that says so. */
function placeOf(button: HTMLElement): HTMLElement {
  let node = button.parentElement;
  while (node !== null && node.style.opacity === '') {
    node = node.parentElement;
  }
  if (node === null) {
    throw new Error('the pager button has no place');
  }
  return node;
}

function counter(props: MediaCarouselProps): HTMLElement {
  return screen.getByTestId(`${props.testID}-counter`);
}

/** A key as the page reports it, with no modifier and outside a text field. */
function pressKey(key: string): void {
  act(() => {
    linksFake.emitKey({
      key,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      inTextField: false,
      preventDefault: () => undefined,
    });
  });
}

/** The keys that are live, as the shortcut list would name them. */
const live = { keys: [] as string[] };

function LiveKeys(): null {
  const list = useActiveShortcuts();
  useEffect(() => {
    live.keys = list.map((entry) => `${entry.key}: ${entry.description}`);
  }, [list]);
  return null;
}

const ARROWS = ['ArrowLeft: Previous', 'ArrowRight: Next'];

function arrows(): string[] {
  return live.keys.filter((entry) => entry.startsWith('Arrow'));
}

/** Draws one carousel beside a probe of the live keys. */
function drawWithKeys(
  props: MediaCarouselProps,
  options: RenderWithProvidersOptions = {},
): HTMLElement {
  live.keys = [];
  return draw(props, options, (carousel) => (
    <>
      {carousel}
      <LiveKeys />
    </>
  ));
}

// The image library is taken in when the first picture is drawn. It loads here before any case,
// so every case draws its pictures at once.
beforeAll(async () => {
  renderWithProviders(<MediaCarousel {...STATES.one} />);
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  cleanup();
});

beforeEach(() => {
  setViewport(...COMPACT);
  images.prefetched = [];
});

afterEach(() => {
  vi.useRealTimers();
});

describe('MediaCarousel', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      for (const theme of ['light', 'dark'] as const) {
        for (const scale of [1, 1.3]) {
          for (const state of STATE_NAMES) {
            const props = ALL[state];
            const root = draw(props, { theme, textScale: scale });
            const name = `${state} ${theme} ${String(scale)} ${String(viewport[0])}`;
            expect(root.getAttribute('data-testid'), name).toBe(props.testID);
            // Every photo is drawn, each under its own key.
            for (const item of props.items) {
              expect(root.querySelectorAll(`[data-photo="${item.key}"]`), name).toHaveLength(1);
            }
            // The box is 4:5 on the well, and its corners are its own: square.
            expect(['0.8', '0.8 / 1'], name).toContain(root.style.aspectRatio);
            expect(root.style.backgroundColor, name).toBe(written(color[theme].well));
            expect(root.style.borderRadius, name).toBe('');
          }
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the seven states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.media-carousel-${kebab(state)}`);
    }
    expect(STATES.one.items).toHaveLength(1);
    expect(STATES.one.items[0].alt).toBe('Photo by Dana Okafor');
    expect(STATES.three.items).toHaveLength(3);
    expect(STATES.ten.items).toHaveLength(10);
    expect(STATES.startAtSecond.index).toBe(1);
    expect(STATES.noBlurhash.items[0].blurhash).toBeNull();
    expect(STATES.prefetching.prefetch).toHaveLength(3);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    // Each photo is an image named by its alt text, the caller's sentence.
    draw(STATES.three);
    for (const item of STATES.three.items) {
      expect(picture(item.key), item.key).toMatchObject({
        accessible: true,
        accessibilityRole: 'image',
        accessibilityLabel: item.alt,
        'aria-label': item.alt,
      });
    }
    // The counter is one image named by the position.
    expect(screen.getByRole('img', { name: 'Photo 1 of 3' })).toBe(counter(STATES.three));
    // Outside a card a page is no control, so the pager itself is the stop a keyboard reaches.
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(pager()['tabIndex']).toBe(0);
    // The pager buttons, where there are any, are named.
    setViewport(...EXPANDED);
    draw(STATES.three);
    expect(screen.getByRole('button', { name: 'Previous' })).toBe(
      screen.getByTestId('gallery.media-carousel-three-previous'),
    );
    expect(screen.getByRole('button', { name: 'Next' })).toBe(
      screen.getByTestId('gallery.media-carousel-three-next'),
    );
    // In a card the page is the box's one press target, named by the alt text.
    draw(STATES.one, {}, (carousel) => (
      <MediaBoxContext value={{ href: '/p/1', onDoubleTap: null, onOpen: null, testID: null }}>
        {carousel}
      </MediaBoxContext>
    ));
    const link = screen.getByRole('link', { name: 'Photo by Dana Okafor' });
    expect(link.getAttribute('href')).toBe('/p/1');
    expect(link.getAttribute('data-testid')).toBe('gallery.media-carousel-one-page-0');
    // There the pages take focus, and the pager is no stop of its own.
    draw(STATES.three, {}, (carousel) => (
      <MediaBoxContext value={{ href: '/p/1', onDoubleTap: null, onOpen: null, testID: null }}>
        {carousel}
      </MediaBoxContext>
    ));
    expect(screen.getAllByRole('link')).toHaveLength(3);
    expect(pager()['tabIndex']).toBeUndefined();
  });

  it('the pager that is a stop has the name ui.media.photoOf and the role group', () => {
    draw(STATES.three);
    expect(pager()['tabIndex']).toBe(0);
    expect(pager()['role']).toBe('group');
    expect(pager()['aria-label']).toBe('Photo 1 of 3');
    // The name follows the page in view.
    scroll('onMomentumScrollEnd', WIDTH);
    expect(pager()['aria-label']).toBe('Photo 2 of 3');
    // In a card the pages are the stops, and the pager says nothing of its own.
    draw(STATES.three, {}, (carousel) => (
      <MediaBoxContext value={{ href: '/p/1', onDoubleTap: null, onOpen: null, testID: null }}>
        {carousel}
      </MediaBoxContext>
    ));
    expect(pager()['role']).toBeUndefined();
    expect(pager()['aria-label']).toBeUndefined();
  });

  it('the pager shows a ring only while it has the focus', () => {
    // A phone draws an outline that has a width whether or not the view has focus, so at rest the
    // pager carries none: the three-photo post showed the focus ring round its photos on a phone.
    const outline = (): Record<string, unknown> => {
      const style = [pager()['style']].flat(Infinity) as (Record<string, unknown> | null)[];
      return Object.fromEntries(
        style
          .flatMap((each) => (each === null ? [] : Object.entries(each)))
          .filter(([name]) => name.startsWith('outline')),
      );
    };
    const tell = (name: 'onFocus' | 'onBlur'): void => {
      const callback = pager()[name];
      if (typeof callback !== 'function') {
        throw new Error(`the pager has no ${name}`);
      }
      act(() => {
        (callback as () => void)();
      });
    };
    draw(STATES.three);
    expect(outline()).toEqual({});
    tell('onFocus');
    expect(outline()).toEqual({ outlineColor: color.light.focusRing, outlineWidth: rule.focus });
    tell('onBlur');
    expect(outline()).toEqual({});
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      const root = draw(props);
      expect(props.testID, state).toMatch(TEST_ID);
      expect(root.getAttribute('data-testid'), state).toBe(props.testID);
      props.items.forEach((_, at) => {
        const id = `${props.testID}-page-${String(at)}`;
        expect(id, state).toMatch(TEST_ID);
        expect(root.contains(screen.getByTestId(id)), state).toBe(true);
      });
    }
    setViewport(...EXPANDED);
    const root = draw(STATES.three);
    for (const part of ['counter', 'previous', 'next']) {
      expect(root.contains(screen.getByTestId(`gallery.media-carousel-three-${part}`))).toBe(true);
    }
  });

  it('respects reduced motion', () => {
    // A photo fades in over its flat color; under reduced motion the fade is the short one.
    draw(STATES.one);
    expect(picture('fixture-one')['transition']).toBe(motion.duration.photoFade);
    draw(STATES.one, { reducedMotion: true });
    expect(picture('fixture-one')['transition']).toBe(motion.duration.fade);
    // Nothing in the box is animated: no transform, no transition, no animation.
    setViewport(...EXPANDED);
    for (const reducedMotion of [false, true]) {
      const root = draw(STATES.three, { reducedMotion });
      run(STATES.three.testID, 'onPointerEnter');
      for (const part of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
        expect(part.style.transitionDuration).toBe('');
        expect(part.style.animationName).toBe('');
      }
    }
    // A pager button's jump is the platform's own scroll, and a cut under reduced motion.
    draw(STATES.three, { reducedMotion: true });
    page.scrolls = [];
    fireEvent.click(screen.getByTestId('gallery.media-carousel-three-next'));
    expect(page.scrolls).toEqual([{ x: WIDTH, y: 0, animated: false }]);
    expect(counter(STATES.three).textContent).toBe('2 / 3');
  });

  it('one photo has no counter', () => {
    const root = draw(STATES.one);
    expect(screen.queryByTestId('gallery.media-carousel-one-counter')).toBeNull();
    expect(
      images.props.filter((each) => each['accessibilityLabel'] === 'Photo by Dana Okafor'),
    ).not.toHaveLength(0);
    expect(root.querySelectorAll('[data-photo]')).toHaveLength(1);
    // One page and no pager: nothing to scroll, and no button at any width.
    expect(page.pagers).toHaveLength(0);
    expect(root.textContent).toBe('');
    setViewport(...EXPANDED);
    draw(STATES.one);
    expect(screen.queryByTestId('gallery.media-carousel-one-previous')).toBeNull();
    expect(screen.queryByTestId('gallery.media-carousel-one-next')).toBeNull();
  });

  it('the counter counts', () => {
    for (const theme of ['light', 'dark'] as const) {
      const root = draw(STATES.three, { theme });
      const chip = counter(STATES.three);
      expect(chip.textContent).toBe('1 / 3');
      expect(chip.getAttribute('aria-label')).toBe('Photo 1 of 3');
      expect(chip.getAttribute('role')).toBe('img');
      // The one thing drawn over a photo: a chip at the top right, which takes no press.
      expect(root.textContent).toBe('1 / 3');
      expect(chip.style.position).toBe('absolute');
      expect(chip.style.top).toBe(`${String(size.mediaControlInset)}px`);
      expect(chip.style.right).toBe(`${String(size.mediaControlInset)}px`);
      expect(chip.style.backgroundColor).toBe(written(color[theme].mediaControlBg));
      expect(chip.style.paddingTop).toBe(`${String(space.x1)}px`);
      expect(chip.style.paddingLeft).toBe(`${String(space.x2)}px`);
      const words = within(chip).getByText('1 / 3');
      expect(words.style.color).toBe(written(color[theme].onMediaControl));
      expect(words.style.fontVariantNumeric).toContain('tabular-nums');
    }
    expect(draw(STATES.ten).textContent).toBe('1 / 10');
    // A carousel that is given a page starts there, by a cut.
    draw(STATES.startAtSecond);
    expect(counter(STATES.startAtSecond).textContent).toBe('2 / 3');
    expect(page.scrolls).toEqual([{ x: WIDTH, y: 0, animated: false }]);
  });

  it('square photos are contained', () => {
    draw(STATES.three);
    expect(STATES.three.items.map((item) => picture(item.key)['contentFit'])).toEqual([
      'cover',
      'contain',
      'cover',
    ]);
    draw(STATES.square);
    expect(picture('fixture-square')['contentFit']).toBe('contain');
    // A photo whose size is not known fills the box.
    draw({
      items: [{ ...STATES.one.items[0], key: 'no-size', width: null, height: null }],
      testID: 'probe.carousel',
    });
    expect(picture('no-size')['contentFit']).toBe('cover');
    // No blurred placeholder is ever handed to the image library.
    for (const each of images.props) {
      expect(each['placeholder']).toBeUndefined();
    }
  });

  it("the placeholder is the photo's color", () => {
    draw(STATES.one);
    const ground = screen.getByTestId('gallery.media-carousel-one-page-0').parentElement;
    expect(ground?.style.backgroundColor).toBe(written('#979695'));
    for (const theme of ['light', 'dark'] as const) {
      draw(STATES.noBlurhash, { theme });
      const well = screen.getByTestId('gallery.media-carousel-no-blurhash-page-0').parentElement;
      expect(well?.style.backgroundColor).toBe(written(color[theme].well));
    }
    // Each page of several has its own, and is as large as the box.
    draw(STATES.three);
    const third = screen.getByTestId('gallery.media-carousel-three-page-2').parentElement;
    expect(third?.style.backgroundColor).toBe(written('#979695'));
    const second = screen.getByTestId('gallery.media-carousel-three-page-1').parentElement;
    expect(second?.style.width).toBe(`${String(WIDTH)}px`);
    expect(second?.style.height).toBe(`${String(WIDTH * 1.25)}px`);
    // A square photo's color waits where the photo will stand, not over the whole page.
    expect(
      screen.getByTestId('gallery.media-carousel-three-page-1-place').style.backgroundColor,
    ).toBe(written('#ddd9d5'));
  });

  it('a square photo stands on the well, with its own color only where it stands', () => {
    for (const theme of ['light', 'dark'] as const) {
      draw(STATES.square, { theme });
      const page = screen.getByTestId('gallery.media-carousel-square-page-0').parentElement;
      // Above and below the photo the box is the well, in both themes: the photo is never framed
      // by a color of its own.
      expect(page?.style.backgroundColor, theme).toBe(written(color[theme].well));
      const place = screen.getByTestId('gallery.media-carousel-square-page-0-place');
      expect(place.style.backgroundColor, theme).toBe(written('#ddd9d5'));
      expect(['1', '1 / 1'], theme).toContain(place.style.aspectRatio);
      expect(place.style.width, theme).toBe('100%');
    }
    // A photo that fills the box has no such place: its color is the page's.
    draw(STATES.one);
    expect(screen.queryByTestId('gallery.media-carousel-one-page-0-place')).toBeNull();
  });

  it('a page settles', () => {
    const onIndexChange = vi.fn();
    draw({ ...STATES.three, onIndexChange });
    expect(pager()).toMatchObject({
      horizontal: true,
      pagingEnabled: true,
      decelerationRate: 'fast',
      showsHorizontalScrollIndicator: false,
      scrollEventThrottle: 16,
    });
    // The end of a fling at the second page.
    scroll('onMomentumScrollEnd', WIDTH);
    expect(onIndexChange.mock.calls).toEqual([[1]]);
    expect(counter(STATES.three).textContent).toBe('2 / 3');
    expect(counter(STATES.three).getAttribute('aria-label')).toBe('Photo 2 of 3');
    // The same page again says nothing.
    scroll('onMomentumScrollEnd', WIDTH);
    expect(onIndexChange).toHaveBeenCalledTimes(1);
    // Where no end is reported: 250 ms after the last scroll event.
    vi.useFakeTimers();
    scroll('onScroll', WIDTH * 1.4);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    scroll('onScroll', WIDTH * 2);
    act(() => {
      vi.advanceTimersByTime(249);
    });
    expect(counter(STATES.three).textContent).toBe('2 / 3');
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(counter(STATES.three).textContent).toBe('3 / 3');
    expect(onIndexChange.mock.calls).toEqual([[1], [2]]);
    // A scroll past the last page settles on the last one.
    scroll('onMomentumScrollEnd', WIDTH * 5);
    expect(counter(STATES.three).textContent).toBe('3 / 3');
    expect(onIndexChange).toHaveBeenCalledTimes(2);
  });

  it('where the box asks for it the pager stands on the media, and only where there is a page', () => {
    setViewport(...EXPANDED);
    const onPage = vi.fn();
    const inside = (carousel: ReactElement): ReactElement => (
      <MediaBoxContext.Provider
        value={{
          href: null,
          onDoubleTap: null,
          onOpen: null,
          testID: null,
          pagers: 'inside',
          onPage,
        }}
      >
        {carousel}
      </MediaBoxContext.Provider>
    );
    draw(STATES.three, {}, inside);
    const place = (part: 'previous' | 'next'): string =>
      placeOf(screen.getByTestId(`${STATES.three.testID}-${part}`)).style.opacity;
    // Shown with no pointer near; nothing before the first page.
    expect(place('previous')).toBe('0');
    expect(place('next')).toBe('1');
    scroll('onMomentumScrollEnd', WIDTH);
    expect(onPage).toHaveBeenLastCalledWith(1);
    expect(place('previous')).toBe('1');
    expect(place('next')).toBe('1');
    scroll('onMomentumScrollEnd', WIDTH * 2);
    expect(onPage).toHaveBeenLastCalledWith(2);
    expect(place('next')).toBe('0');
  });

  it('no pager at compact', () => {
    draw(STATES.three);
    expect(screen.queryByTestId('gallery.media-carousel-three-previous')).toBeNull();
    expect(screen.queryByTestId('gallery.media-carousel-three-next')).toBeNull();
    // A pointer changes nothing there.
    run(STATES.three.testID, 'onPointerEnter');
    expect(screen.queryByTestId('gallery.media-carousel-three-next')).toBeNull();
  });

  it('pager at expanded', () => {
    setViewport(...EXPANDED);
    draw(STATES.three);
    const previous = screen.getByTestId('gallery.media-carousel-three-previous');
    const next = screen.getByTestId('gallery.media-carousel-three-next');
    const places = [placeOf(previous), placeOf(next)];
    // Outside the box, never over a photo: each strip starts at the box's edge and goes outward.
    const room = size.buttonSmall + space.x2;
    expect(places[0]?.style.left).toBe(`${String(-room)}px`);
    expect(places[1]?.style.right).toBe(`${String(-room)}px`);
    for (const place of places) {
      expect(place.style.width).toBe(`${String(room)}px`);
      expect(place.style.opacity).toBe('0');
      expect(place.style.pointerEvents).toBe('none');
    }
    // Under a pointer both show, and go when it leaves.
    run(STATES.three.testID, 'onPointerEnter');
    for (const place of places) {
      expect(place.style.opacity).toBe('1');
      expect(place.style.pointerEvents).toBe('auto');
    }
    run(STATES.three.testID, 'onPointerLeave');
    for (const place of places) {
      expect(place.style.opacity).toBe('0');
    }
    // Each is off at its end.
    expect(previous.getAttribute('aria-disabled')).toBe('true');
    expect(next.getAttribute('aria-disabled')).toBeNull();
    // A press scrolls one page, by the platform's own animation; the page shows when it settles.
    page.scrolls = [];
    fireEvent.click(next);
    expect(page.scrolls).toEqual([{ x: WIDTH, y: 0, animated: true }]);
    expect(counter(STATES.three).textContent).toBe('1 / 3');
    scroll('onMomentumScrollEnd', WIDTH);
    expect(counter(STATES.three).textContent).toBe('2 / 3');
    expect(previous.getAttribute('aria-disabled')).toBeNull();
    // With focus on either button both show, and go with the focus.
    for (const button of [next, previous]) {
      act(() => {
        button.focus();
      });
      for (const place of places) {
        expect(place.style.opacity).toBe('1');
      }
      act(() => {
        button.blur();
      });
      for (const place of places) {
        expect(place.style.opacity).toBe('0');
        expect(place.style.pointerEvents).toBe('none');
      }
    }
    // A button that is turned off at its end while it has focus keeps the pager no longer.
    act(() => {
      next.focus();
    });
    fireEvent.click(next);
    scroll('onMomentumScrollEnd', WIDTH * 2);
    expect(next.getAttribute('aria-disabled')).toBe('true');
    for (const place of places) {
      expect(place.style.opacity).toBe('0');
    }
    page.scrolls = [];
    fireEvent.click(previous);
    expect(page.scrolls).toEqual([{ x: WIDTH, y: 0, animated: true }]);
    // With reduced motion the jump is a cut, and the page shows at once.
    draw(STATES.three, { reducedMotion: true });
    page.scrolls = [];
    fireEvent.click(screen.getByTestId('gallery.media-carousel-three-next'));
    expect(page.scrolls).toEqual([{ x: WIDTH, y: 0, animated: false }]);
    expect(counter(STATES.three).textContent).toBe('2 / 3');
    // The medium shell has them too.
    setViewport(820, 1180);
    draw(STATES.three);
    expect(screen.getByTestId('gallery.media-carousel-three-next')).toBeDefined();
  });

  it('has the pager buttons at medium and expanded only', () => {
    const t = getI18n().getFixedT('en', 'common');
    const names = [t('ui.carousel.previous'), t('ui.carousel.next')];
    for (const [width, height] of [
      [820, 1180],
      [1440, 900],
    ] as const) {
      setViewport(width, height);
      draw(STATES.three);
      for (const name of names) {
        // Hidden until hover or focus, the buttons still reach a screen reader, and the one that
        // can be pressed on this page stays in the Tab order.
        const button = screen.getByRole('button', { name, hidden: true });
        expect(button.closest('[aria-hidden]'), `${name} ${String(width)}`).toBeNull();
        if (button.getAttribute('aria-disabled') !== 'true') {
          expect(button.getAttribute('tabindex'), `${name} ${String(width)}`).toBe('0');
        }
      }
    }
    setViewport(390, 844);
    draw(STATES.three);
    for (const name of names) {
      expect(screen.queryByRole('button', { name, hidden: true }), name).toBeNull();
    }
  });

  it('focus on the page in view shows the pager buttons', () => {
    setViewport(...EXPANDED);
    // In a card each page is a press target, which takes focus.
    draw(STATES.three, {}, (carousel) => (
      <MediaBoxContext value={{ href: '/p/1', onDoubleTap: null, onOpen: null, testID: null }}>
        {carousel}
      </MediaBoxContext>
    ));
    const places = [
      placeOf(screen.getByTestId('gallery.media-carousel-three-previous')),
      placeOf(screen.getByTestId('gallery.media-carousel-three-next')),
    ];
    const layer = screen.getAllByRole('link', { name: 'Photo 1 of 3 by Dana Okafor' })[0];
    if (layer === undefined) {
      throw new Error('the page in view has no press target');
    }
    for (const place of places) {
      expect(place.style.opacity).toBe('0');
    }
    act(() => {
      layer.focus();
    });
    for (const place of places) {
      expect(place.style.opacity).toBe('1');
      expect(place.style.pointerEvents).toBe('auto');
    }
    act(() => {
      layer.blur();
    });
    for (const place of places) {
      expect(place.style.opacity).toBe('0');
      expect(place.style.pointerEvents).toBe('none');
    }
    // Outside a card the pager is the stop: focus on it shows the buttons as well.
    draw(STATES.three);
    const outside = [
      placeOf(screen.getByTestId('gallery.media-carousel-three-previous')),
      placeOf(screen.getByTestId('gallery.media-carousel-three-next')),
    ];
    for (const [name, opacity] of [
      ['onFocus', '1'],
      ['onBlur', '0'],
    ] as const) {
      const callback = pager()[name];
      if (typeof callback !== 'function') {
        throw new Error(`the pager has no ${name}`);
      }
      act(() => {
        callback();
      });
      for (const place of outside) {
        expect(place.style.opacity).toBe(opacity);
      }
    }
  });

  it('arrows page a focused carousel', () => {
    setViewport(...EXPANDED);
    const onIndexChange = vi.fn();
    drawWithKeys({ ...STATES.three, onIndexChange });
    act(() => {
      screen.getByTestId('gallery.media-carousel-three-next').focus();
    });
    expect(arrows()).toEqual(ARROWS);
    page.scrolls = [];
    // The key does what the pager button does: one page, by the platform's animation.
    pressKey('ArrowRight');
    expect(page.scrolls).toEqual([{ x: WIDTH, y: 0, animated: true }]);
    scroll('onMomentumScrollEnd', WIDTH);
    expect(counter(STATES.three).textContent).toBe('2 / 3');
    pressKey('ArrowLeft');
    expect(page.scrolls.at(-1)).toEqual({ x: 0, y: 0, animated: true });
    scroll('onMomentumScrollEnd', 0);
    expect(counter(STATES.three).textContent).toBe('1 / 3');
    expect(onIndexChange.mock.calls).toEqual([[1], [0]]);
    // At the first page Left changes nothing.
    page.scrolls = [];
    pressKey('ArrowLeft');
    expect(page.scrolls).toEqual([]);
    expect(counter(STATES.three).textContent).toBe('1 / 3');
    expect(onIndexChange).toHaveBeenCalledTimes(2);

    // Under reduced motion the key cuts to the page, and at the last page Right changes nothing.
    drawWithKeys(STATES.three, { reducedMotion: true });
    act(() => {
      screen.getByTestId('gallery.media-carousel-three-next').focus();
    });
    pressKey('ArrowRight');
    expect(counter(STATES.three).textContent).toBe('2 / 3');
    pressKey('ArrowRight');
    expect(counter(STATES.three).textContent).toBe('3 / 3');
    page.scrolls = [];
    pressKey('ArrowRight');
    expect(page.scrolls).toEqual([]);
    expect(counter(STATES.three).textContent).toBe('3 / 3');
  });

  it('arrows do nothing without focus', () => {
    setViewport(...EXPANDED);
    drawWithKeys(STATES.three);
    expect(arrows()).toEqual([]);
    page.scrolls = [];
    pressKey('ArrowRight');
    expect(page.scrolls).toEqual([]);
    expect(counter(STATES.three).textContent).toBe('1 / 3');
    // And none once the focus has left the carousel.
    const next = screen.getByTestId('gallery.media-carousel-three-next');
    act(() => {
      next.focus();
    });
    expect(arrows()).toEqual(ARROWS);
    act(() => {
      next.blur();
    });
    expect(arrows()).toEqual([]);
    pressKey('ArrowRight');
    expect(page.scrolls).toEqual([]);
  });

  it('a single page registers nothing', () => {
    setViewport(...EXPANDED);
    // In a card the one photo is a link, which takes the focus.
    live.keys = [];
    draw(STATES.one, {}, (carousel) => (
      <MediaBoxContext value={{ href: '/p/1', onDoubleTap: null, onOpen: null, testID: null }}>
        {carousel}
        <LiveKeys />
      </MediaBoxContext>
    ));
    act(() => {
      screen.getByRole('link', { name: 'Photo by Dana Okafor' }).focus();
    });
    expect(arrows()).toEqual([]);
    page.scrolls = [];
    pressKey('ArrowRight');
    expect(page.scrolls).toEqual([]);
  });

  it('prefetch', async () => {
    draw(STATES.prefetching);
    await act(async () => {
      await vi.dynamicImportSettled();
    });
    expect(images.prefetched).toEqual([[...STATES.prefetching.prefetch]]);
    // The same list again fetches nothing more; a carousel with none fetches nothing.
    images.prefetched = [];
    draw(STATES.three);
    await act(async () => {
      await vi.dynamicImportSettled();
    });
    expect(images.prefetched).toEqual([]);
  });
});
