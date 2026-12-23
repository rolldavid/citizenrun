import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import type * as ReactNative from 'react-native';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, size, space } from '@/ui/tokens';

import { HeldMedia } from './held-media';
import type { HeldMediaProps } from './held-media';
import { GROUND, PREVIEW, STATES } from './held-media.fixtures';

// The image library draws nothing in jsdom. The stand-in keeps the props each picture is drawn with.
const images = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));

vi.mock('expo-image', () => ({
  Image: (props: Record<string, unknown>): ReactElement => {
    images.props.push({ ...props });
    return createElement('div', { 'data-photo': props['recyclingKey'] });
  },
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

// The props each View receives: the layout callback the page never runs here.
const views = vi.hoisted(() => {
  const state: { props: Record<string, unknown>[] } = { props: [] };
  return state;
});

vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactNative>();
  return {
    ...actual,
    View: (props: ReactNative.ViewProps): ReactElement => {
      views.props.push({ ...props });
      return createElement(actual.View, props);
    },
  };
});

type StateName = keyof typeof STATES;

const STATE_NAMES = [
  'blurred',
  'notBlurred',
  'blurredTall',
  'blurredUnknownSize',
  'longCoverText',
] as const;

const ALL: Readonly<Record<StateName, HeldMediaProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const COVER_TEXT = 'Held for review. This may be disturbing.';

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

type Drawn = { root: HTMLElement; again: (props: HeldMediaProps) => void };

/** Renders one held picture, in place of whatever was drawn before. */
function draw(props: HeldMediaProps, options: RenderWithProvidersOptions = {}): Drawn {
  cleanup();
  images.props = [];
  views.props = [];
  const view = renderWithProviders(<HeldMedia {...props} />, options);
  return {
    root: screen.getByTestId(props.testID),
    again: (next) => {
      view.rerender(<HeldMedia {...next} />);
    },
  };
}

/** The props the picture was drawn with last. */
function picture(): Record<string, unknown> {
  const found = images.props.at(-1);
  if (found === undefined) {
    throw new Error('no picture is drawn');
  }
  return found;
}

/** The well the picture stands in: the box with the picture's own shape. */
function boxOf(root: HTMLElement): HTMLElement {
  const box = root.firstElementChild;
  if (!(box instanceof HTMLElement)) {
    throw new Error('the held picture has no box');
  }
  return box;
}

/** Lays the notice out as the page would: tells the box how tall the notice over it is drawn. */
function layOutNotice(height: number): void {
  const onLayout = views.props.findLast((props) => typeof props['onLayout'] === 'function')?.[
    'onLayout'
  ];
  if (typeof onLayout !== 'function') {
    throw new Error('no notice is drawn');
  }
  act(() => {
    onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 272, height } } });
  });
}

function press(testID: string): void {
  fireEvent.click(screen.getByTestId(testID));
}

// The image library is taken in when the first picture is drawn. It loads here before any case,
// so every case draws its picture at once.
beforeAll(async () => {
  renderWithProviders(<HeldMedia {...STATES.notBlurred} />);
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  cleanup();
});

describe('HeldMedia', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const props = ALL[state];
          const { root } = draw(props, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          expect(root.getAttribute('data-testid'), name).toBe(props.testID);
          expect(root.querySelectorAll('[data-photo]'), name).toHaveLength(1);
          // On the well, at the picture's own shape, with square corners.
          const box = boxOf(root);
          expect(box.style.backgroundColor, name).toBe(written(color[theme].well));
          expect(box.style.borderRadius, name).toBe('');
          expect(root.textContent, name).toBe(
            props.blurred ? `${props.coverText}${props.showLabel}` : '',
          );
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the five states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.held-media-${kebab(state)}`);
    }
    expect(STATES.blurred).toMatchObject({
      blurred: true,
      coverText: COVER_TEXT,
      showLabel: 'Show',
      hideLabel: 'Hide',
    });
    expect(STATES.notBlurred.blurred).toBe(false);
    expect(STATES.blurredUnknownSize.image).toMatchObject({ width: null, height: null });
    expect(STATES.longCoverText.coverText).toHaveLength(200);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    const { root } = draw(STATES.blurred);
    // The picture reaches no screen reader; the notice and its one action do.
    expect(picture()).toMatchObject({ alt: '', accessibilityLabel: '' });
    expect(root.querySelector('[data-photo]')?.parentElement?.getAttribute('aria-hidden')).toBe(
      'true',
    );
    expect(within(root).getByText(COVER_TEXT)).toBeDefined();
    expect(screen.getAllByRole('button')).toEqual([screen.getByRole('button', { name: 'Show' })]);
    press('gallery.held-media-blurred-show');
    expect(screen.getAllByRole('button')).toEqual([screen.getByRole('button', { name: 'Hide' })]);
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      const { root } = draw(props);
      expect(props.testID, state).toMatch(TEST_ID);
      expect(root.getAttribute('data-testid'), state).toBe(props.testID);
      if (!props.blurred) {
        continue;
      }
      expect(`${props.testID}-show`, state).toMatch(TEST_ID);
      expect(root.contains(screen.getByTestId(`${props.testID}-show`)), state).toBe(true);
      press(`${props.testID}-show`);
      expect(root.contains(screen.getByTestId(`${props.testID}-hide`)), state).toBe(true);
    }
  });

  it('respects reduced motion', () => {
    // Showing and hiding are cuts: nothing in the box is animated, with or without reduced motion.
    for (const reducedMotion of [false, true]) {
      const { root } = draw(STATES.blurred, { reducedMotion });
      expect(picture()['transition']).toBeUndefined();
      press('gallery.held-media-blurred-show');
      expect(picture()['transition']).toBeUndefined();
      for (const each of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
        expect(each.style.transitionDuration).toBe('');
        expect(each.style.animationName).toBe('');
      }
    }
  });

  it('the box has the shape of the picture', () => {
    expect(['0.8', '0.8 / 1']).toContain(boxOf(draw(STATES.blurred).root).style.aspectRatio);
    expect(['0.5625', '0.5625 / 1']).toContain(
      boxOf(draw(STATES.blurredTall).root).style.aspectRatio,
    );
    // A picture whose size is not known stands in a square.
    expect(['1', '1 / 1']).toContain(boxOf(draw(STATES.blurredUnknownSize).root).style.aspectRatio);
    // It is never cropped.
    expect(picture()['contentFit']).toBe('contain');
  });

  it('blurred until shown', () => {
    const { root } = draw(STATES.blurred);
    expect(picture()['blurRadius']).toBe(size.heldBlur);
    expect(size.heldBlur).toBe(40);
    expect(picture()).toMatchObject({
      source: { uri: STATES.blurred.image.url },
      recyclingKey: STATES.blurred.image.key,
    });
    expect(within(root).getByText(COVER_TEXT)).toBeDefined();
    const show = screen.getByRole('button', { name: 'Show' });
    expect(show.getAttribute('data-testid')).toBe('gallery.held-media-blurred-show');
    expect(screen.queryByTestId('gallery.held-media-blurred-hide')).toBeNull();
    // The notice stands over the picture, inside its box.
    expect(boxOf(root).contains(show)).toBe(true);
    // A long cover text is said whole.
    const long = draw(STATES.longCoverText);
    expect(within(long.root).getByText(STATES.longCoverText.coverText)).toBeDefined();
  });

  it('the box grows to hold a notice taller than the picture', () => {
    const { root } = draw(STATES.longCoverText);
    const box = boxOf(root);
    // Before the page has measured the notice the box has the picture's shape and nothing more.
    expect(box.style.minHeight).toBe('');
    // A long sentence at a large text size in a narrow box: taller than the box's own 370.
    layOutNotice(559.2);
    expect(box.style.minHeight).toBe(`${String(560 + 2 * space.x3)}px`);
    expect(['0.8', '0.8 / 1']).toContain(box.style.aspectRatio);
    // The notice and its one control are still inside the box, over a picture that is still blurred.
    expect(box.contains(screen.getByRole('button', { name: 'Show' }))).toBe(true);
    expect(picture()['blurRadius']).toBe(size.heldBlur);

    // Once shown there is no notice to hold: the box is the picture's shape again.
    press('gallery.held-media-long-cover-text-show');
    expect(boxOf(root).style.minHeight).toBe('');
  });

  it('one reveal', () => {
    const onReveal = vi.fn();
    const { root } = draw({ ...STATES.blurred, onReveal });
    press('gallery.held-media-blurred-show');
    expect(onReveal).toHaveBeenCalledTimes(1);
    expect(picture()['blurRadius']).toBeUndefined();
    expect(screen.queryByTestId('gallery.held-media-blurred-show')).toBeNull();
    expect(within(root).queryByText(COVER_TEXT)).toBeNull();
    // A small button under the box hides it again, and says nothing to the screen.
    const hide = screen.getByRole('button', { name: 'Hide' });
    expect(hide.getAttribute('data-testid')).toBe('gallery.held-media-blurred-hide');
    expect(boxOf(root).contains(hide)).toBe(false);
    press('gallery.held-media-blurred-hide');
    expect(picture()['blurRadius']).toBe(size.heldBlur);
    expect(screen.getByRole('button', { name: 'Show' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Hide' })).toBeNull();
    expect(onReveal).toHaveBeenCalledTimes(1);
    // Shown again, it reports again: once for each reveal.
    press('gallery.held-media-blurred-show');
    expect(onReveal).toHaveBeenCalledTimes(2);
  });

  it('not blurred', () => {
    const { root } = draw(STATES.notBlurred);
    expect(picture()['blurRadius']).toBeUndefined();
    expect(screen.queryByRole('button')).toBeNull();
    expect(root.textContent).toBe('');
  });

  it('never downloadable', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      const { root } = draw(props);
      for (const shown of [false, true]) {
        if (shown && props.blurred) {
          press(`${props.testID}-show`);
        }
        const name = `${state} ${String(shown)}`;
        expect(screen.queryByRole('link'), name).toBeNull();
        expect(root.querySelector('a'), name).toBeNull();
        expect(picture()['draggable'], name).toBe(false);
        expect(picture()['pointerEvents'], name).toBe('none');
        // The one control is the reveal, or the button that hides the picture again.
        expect(screen.queryAllByRole('button').length, name).toBe(props.blurred ? 1 : 0);
      }
    }
  });

  it('a new image starts blurred', () => {
    const { again } = draw(STATES.blurred);
    press('gallery.held-media-blurred-show');
    expect(picture()['blurRadius']).toBeUndefined();
    again({ ...STATES.blurred, image: { ...STATES.blurred.image, key: 'another-held-picture' } });
    expect(picture()).toMatchObject({
      recyclingKey: 'another-held-picture',
      blurRadius: size.heldBlur,
    });
    expect(screen.getByRole('button', { name: 'Show' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Hide' })).toBeNull();
    // And the first one again is covered as well: a reveal is of the picture on screen.
    again(STATES.blurred);
    expect(picture()['blurRadius']).toBe(size.heldBlur);
  });
});
