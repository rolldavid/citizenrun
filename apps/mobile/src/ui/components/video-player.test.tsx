import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { cloneElement, createElement } from 'react';
import type { ReactElement } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import type * as VideoModule from '@/platform/video';
import { videoFake } from '@/test/platform/video';
import type { VideoFakeCall } from '@/test/platform/video';
import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { motion } from '@/ui/motion';
import { color, rule, size } from '@/ui/tokens';

import { MediaBoxContext } from './media-tap-layer';
import { VideoPlayer } from './video-player';
import type { VideoPlayerProps } from './video-player';
import { GROUND, PREVIEW, STATES } from './video-player.fixtures';

// The fake player view records what it is asked to do; the props it is mounted with are kept here
// as well, for the one a call does not carry.
const surfaces = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));

vi.mock('@/platform/video', async () => {
  const fake = await vi.importActual<typeof VideoModule>('@/test/platform/video');
  return {
    ...fake,
    video: {
      ...fake.video,
      Surface: (props: VideoModule.VideoSurfaceProps): ReactElement => {
        surfaces.props.push({ ...props });
        return createElement(fake.video.Surface, props);
      },
    },
  };
});

// The image library draws nothing in jsdom. The stand-in keeps the props each poster is drawn with.
const images = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));

vi.mock('expo-image', () => ({
  Image: (props: Record<string, unknown>): ReactElement => {
    images.props.push({ ...props });
    return createElement('div', { 'data-photo': props['recyclingKey'] });
  },
}));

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
  'inactive',
  'activeAutoplay',
  'activeSoundOn',
  'autoplayOff',
  'failedSource',
  'landscape',
  'unknownDuration',
] as const;

const ALL: Readonly<Record<StateName, VideoPlayerProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const CLIP = 'fixture-clip';
const FAILED_TEXT = "This video can't play right now.";

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

type Drawn = {
  root: HTMLElement;
  /** Draws the same player again with other props, as its screen would. */
  again: (props: VideoPlayerProps) => void;
};

/** Renders one player, in place of whatever was drawn before, with no call recorded yet. */
function draw(props: VideoPlayerProps, options: RenderWithProvidersOptions = {}): Drawn {
  cleanup();
  videoFake.reset();
  surfaces.props = [];
  images.props = [];
  const view = renderWithProviders(<VideoPlayer {...props} />, options);
  return {
    root: screen.getByTestId(props.testID),
    again: (next) => {
      view.rerender(<VideoPlayer {...next} />);
    },
  };
}

/** What the player view was asked to do, in order, without the app's own mute calls. */
function calls(): VideoFakeCall[] {
  return videoFake.calls.filter((call) => call.op !== 'setMuted');
}

function part(props: VideoPlayerProps, name: 'mute' | 'play' | 'failed' | 'media' | 'surface') {
  return screen.queryByTestId(`${props.testID}-${name}`);
}

function press(props: VideoPlayerProps, name: 'mute' | 'play' | 'media'): void {
  const target = part(props, name);
  if (target === null) {
    throw new Error(`the player ${props.testID} draws no ${name}`);
  }
  fireEvent.click(target);
}

function emit(run: () => void): void {
  act(() => {
    run();
  });
}

/** True while the poster is drawn. */
function posterDrawn(root: HTMLElement): boolean {
  return root.querySelector('[data-photo]') !== null;
}

/** The interface icon a control draws: the path data of its drawing. */
function drawingOf(control: HTMLElement | null): string {
  return [...(control?.querySelectorAll('path') ?? [])]
    .map((path) => path.getAttribute('d') ?? '')
    .join(' ');
}

// The image library is taken in when the first poster is drawn. It loads here before any case, so
// every case draws its poster at once.
beforeAll(async () => {
  renderWithProviders(<VideoPlayer {...STATES.inactive} />);
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  cleanup();
});

describe('VideoPlayer', () => {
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
          // The shared 4:5 box, cut at its own square edges, on the poster's flat color or the well.
          expect(['0.8', '0.8 / 1'], name).toContain(root.style.aspectRatio);
          expect(root.style.overflow, name).toBe('hidden');
          expect(root.style.borderRadius, name).toBe('');
          expect(root.style.backgroundColor, name).toBe(
            written(props.poster.blurhash === null ? color[theme].well : '#837e98'),
          );
          expect(posterDrawn(root), name).toBe(true);
          // The player view mounts in the active cell alone.
          expect(part(props, 'surface') !== null, name).toBe(props.active);
          // No scrubber, no time label, no fullscreen button: the length is never drawn.
          expect(root.textContent, name).toBe('');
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
      expect(ALL[state].testID, state).toBe(`gallery.video-player-${kebab(state)}`);
    }
    expect(STATES.inactive).toMatchObject({ active: false, source: { key: CLIP } });
    expect(STATES.activeAutoplay).toMatchObject({ active: true, autoplay: true, muted: true });
    expect(STATES.activeSoundOn.muted).toBe(false);
    expect(STATES.autoplayOff.autoplay).toBe(false);
    expect(STATES.failedSource.source.key).toBe('fixture-missing');
    expect(STATES.landscape.poster.key).toBe('fixture-photo-16x9');
    expect(STATES.unknownDuration.durationMs).toBeNull();
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    // On a page with no address of its own the box is a button, named by the alt text.
    draw(STATES.activeAutoplay);
    const box = screen.getByRole('button', { name: 'Video by Dana Okafor' });
    expect(box).toBe(part(STATES.activeAutoplay, 'media'));
    // The poster reaches no screen reader: the box says its name.
    const [poster] = images.props;
    expect(poster).toMatchObject({ alt: '', accessibilityLabel: '' });
    expect(
      screen
        .getByTestId(STATES.activeAutoplay.testID)
        .querySelector('[data-photo]')
        ?.parentElement?.getAttribute('aria-hidden'),
    ).toBe('true');
    // The controls are siblings of the box's press target, never inside it.
    const mute = screen.getByRole('button', { name: 'Unmute' });
    expect(mute).toBe(part(STATES.activeAutoplay, 'mute'));
    expect(box.contains(mute)).toBe(false);
    draw(STATES.autoplayOff);
    const play = screen.getByRole('button', { name: 'Play video' });
    expect(play).toBe(part(STATES.autoplayOff, 'play'));
    expect(part(STATES.autoplayOff, 'media')?.contains(play)).toBe(false);
    // In a card the box goes to the post: a link, named the same.
    cleanup();
    renderWithProviders(
      <MediaBoxContext
        value={{ href: '/p/1', onDoubleTap: null, onOpen: null, testID: 'feed.item-media' }}
      >
        <VideoPlayer {...STATES.activeAutoplay} />
      </MediaBoxContext>,
    );
    const link = screen.getByRole('link', { name: 'Video by Dana Okafor' });
    expect(link.getAttribute('href')).toBe('/p/1');
    expect(link.getAttribute('data-testid')).toBe('feed.item-media');
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      const { root } = draw(props);
      expect(props.testID, state).toMatch(TEST_ID);
      expect(root.getAttribute('data-testid'), state).toBe(props.testID);
      expect(root.contains(part(props, 'media')), state).toBe(true);
    }
    draw(STATES.activeAutoplay);
    expect(part(STATES.activeAutoplay, 'surface')).not.toBeNull();
    expect(part(STATES.activeAutoplay, 'mute')).not.toBeNull();
    draw(STATES.autoplayOff);
    expect(part(STATES.autoplayOff, 'play')).not.toBeNull();
    draw(STATES.failedSource);
    emit(() => {
      videoFake.emitError('fixture-missing');
    });
    expect(part(STATES.failedSource, 'failed')).not.toBeNull();
  });

  it('respects reduced motion', () => {
    // The poster fades in over its flat color; under reduced motion the fade is the short one.
    draw(STATES.inactive);
    expect(images.props.at(-1)?.['transition']).toBe(motion.duration.photoFade);
    draw(STATES.inactive, { reducedMotion: true });
    expect(images.props.at(-1)?.['transition']).toBe(motion.duration.fade);
    // Nothing around a video animates, with or without reduced motion.
    for (const reducedMotion of [false, true]) {
      const { root } = draw(STATES.activeAutoplay, { reducedMotion });
      for (const each of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
        expect(each.style.transitionDuration).toBe('');
        expect(each.style.animationName).toBe('');
      }
    }
  });

  it('inactive shows only the poster', () => {
    const { root } = draw(STATES.inactive);
    expect(calls()).toEqual([]);
    expect(part(STATES.inactive, 'surface')).toBeNull();
    expect(part(STATES.inactive, 'mute')).toBeNull();
    expect(part(STATES.inactive, 'play')).toBeNull();
    expect(part(STATES.inactive, 'failed')).toBeNull();
    expect(posterDrawn(root)).toBe(true);
    expect(images.props.at(-1)).toMatchObject({
      source: { uri: STATES.inactive.poster.url },
      recyclingKey: STATES.inactive.poster.key,
    });
    // No blurred placeholder is ever handed to the image library.
    expect(images.props.at(-1)?.['placeholder']).toBeUndefined();
  });

  it('active autoplays muted', () => {
    draw(STATES.activeAutoplay);
    expect(calls()).toEqual([{ op: 'mount', itemId: CLIP, muted: true, playing: true }]);
    expect(surfaces.props.at(-1)).toMatchObject({
      itemId: CLIP,
      source: { uri: STATES.activeAutoplay.source.url, cacheKey: CLIP },
    });
    const mute = part(STATES.activeAutoplay, 'mute');
    expect(mute?.getAttribute('aria-label')).toBe('Unmute');
    expect(part(STATES.activeAutoplay, 'play')).toBeNull();
    // It draws the muted icon, which is not the one for sound.
    draw(STATES.activeSoundOn);
    const sound = drawingOf(part(STATES.activeSoundOn, 'mute'));
    draw(STATES.activeAutoplay);
    const muted = drawingOf(part(STATES.activeAutoplay, 'mute'));
    expect(muted).not.toBe('');
    expect(muted).not.toBe(sound);
    for (const theme of ['light', 'dark'] as const) {
      draw(STATES.activeAutoplay, { theme });
      // A round chip on the media control ground, at the bottom right, with its full press target.
      const chip = part(STATES.activeAutoplay, 'mute')?.querySelector<HTMLElement>(
        '[style*="background-color"]',
      );
      expect(chip?.style.backgroundColor).toBe(written(color[theme].mediaControlBg));
      expect(chip?.style.width).toBe(`${String(size.mediaControl)}px`);
      expect(chip?.style.height).toBe(`${String(size.mediaControl)}px`);
      const place = part(STATES.activeAutoplay, 'mute')?.parentElement;
      expect(place?.style.position).toBe('absolute');
      expect(place?.style.right).toBe(`${String(size.mediaControlInset)}px`);
      expect(place?.style.bottom).toBe(`${String(size.mediaControlInset)}px`);
    }
  });

  it('sound on', () => {
    const onToggleMute = vi.fn();
    draw({ ...STATES.activeSoundOn, onToggleMute });
    expect(calls()).toEqual([{ op: 'mount', itemId: CLIP, muted: false, playing: true }]);
    const mute = part(STATES.activeSoundOn, 'mute');
    expect(mute?.getAttribute('aria-label')).toBe('Mute');
    expect(drawingOf(mute)).not.toBe('');
    press(STATES.activeSoundOn, 'mute');
    expect(onToggleMute).toHaveBeenCalledTimes(1);
    // The press is the mute button's alone: the video plays on.
    expect(calls()).toHaveLength(1);
  });

  it('reduced motion turns autoplay off', () => {
    draw(STATES.activeAutoplay, { reducedMotion: true });
    expect(calls()).toEqual([{ op: 'mount', itemId: CLIP, muted: true, playing: false }]);
    expect(part(STATES.activeAutoplay, 'play')).not.toBeNull();
    expect(part(STATES.activeAutoplay, 'mute')).not.toBeNull();
    press(STATES.activeAutoplay, 'play');
    expect(calls().at(-1)).toEqual({ op: 'update', itemId: CLIP, muted: true, playing: true });
    expect(part(STATES.activeAutoplay, 'play')).toBeNull();
  });

  it('autoplay off waits for a press', () => {
    draw(STATES.autoplayOff);
    expect(calls()).toEqual([{ op: 'mount', itemId: CLIP, muted: true, playing: false }]);
    const play = part(STATES.autoplayOff, 'play');
    expect(play?.getAttribute('aria-label')).toBe('Play video');
    expect(play?.getAttribute('role')).toBe('button');
    // A block at the middle of the box, on the media control ground.
    const block = play?.querySelector<HTMLElement>('[style*="background-color"]');
    expect(block?.style.backgroundColor).toBe(written(color.light.mediaControlBg));
    expect(block?.style.width).toBe(`${String(size.playControl)}px`);
    expect(block?.style.height).toBe(`${String(size.playControl)}px`);
    expect(play?.parentElement?.style.alignItems).toBe('center');
    expect(play?.parentElement?.style.justifyContent).toBe('center');
    press(STATES.autoplayOff, 'play');
    expect(calls().at(-1)).toEqual({ op: 'update', itemId: CLIP, muted: true, playing: true });
    expect(part(STATES.autoplayOff, 'play')).toBeNull();
  });

  it('a refused autoplay keeps the poster', () => {
    const { root } = draw(STATES.activeAutoplay);
    emit(() => {
      videoFake.emitAutoplayBlocked(CLIP);
    });
    expect(calls().at(-1)).toEqual({ op: 'update', itemId: CLIP, muted: true, playing: false });
    expect(posterDrawn(root)).toBe(true);
    expect(part(STATES.activeAutoplay, 'play')).not.toBeNull();
    // It stays until it is pressed: a change of the sound does not bring autoplay back.
    emit(() => undefined);
    expect(part(STATES.activeAutoplay, 'play')).not.toBeNull();
    expect(calls().at(-1)).toMatchObject({ playing: false });
    press(STATES.activeAutoplay, 'play');
    expect(calls().at(-1)).toEqual({ op: 'update', itemId: CLIP, muted: true, playing: true });
    expect(part(STATES.activeAutoplay, 'play')).toBeNull();
  });

  it('a failure keeps the poster and says so', () => {
    for (const theme of ['light', 'dark'] as const) {
      const { root } = draw(STATES.failedSource, { theme });
      expect(calls()).toEqual([
        { op: 'mount', itemId: 'fixture-missing', muted: true, playing: true },
      ]);
      emit(() => {
        videoFake.emitError('fixture-missing');
      });
      expect(calls().at(-1)).toEqual({ op: 'unmount', itemId: 'fixture-missing' });
      expect(part(STATES.failedSource, 'surface')).toBeNull();
      expect(posterDrawn(root)).toBe(true);
      const said = screen.getByRole('alert');
      expect(said).toBe(part(STATES.failedSource, 'failed'));
      expect(said.textContent).toBe(FAILED_TEXT);
      expect(root.textContent).toBe(FAILED_TEXT);
      // A chip of the control family at the bottom left, inside the box.
      expect(said.style.backgroundColor).toBe(written(color[theme].mediaControlBg));
      expect(said.parentElement?.style.left).toBe(`${String(size.mediaControlInset)}px`);
      expect(said.parentElement?.style.bottom).toBe(`${String(size.mediaControlInset)}px`);
      expect(part(STATES.failedSource, 'mute')).toBeNull();
      expect(part(STATES.failedSource, 'play')).not.toBeNull();
      // The play block mounts the player view once more.
      press(STATES.failedSource, 'play');
      expect(calls().filter((call) => call.op === 'mount')).toHaveLength(2);
      expect(calls().at(-1)).toEqual({
        op: 'mount',
        itemId: 'fixture-missing',
        muted: true,
        playing: true,
      });
      expect(screen.queryByRole('alert')).toBeNull();
      expect(part(STATES.failedSource, 'mute')).not.toBeNull();
      expect(part(STATES.failedSource, 'play')).toBeNull();
    }
  });

  it('the first frame hides the poster', () => {
    const { root, again } = draw(STATES.activeAutoplay);
    expect(posterDrawn(root)).toBe(true);
    emit(() => {
      videoFake.emitFirstFrame(CLIP);
    });
    expect(posterDrawn(root)).toBe(false);
    expect(part(STATES.activeAutoplay, 'surface')).not.toBeNull();
    // A cell that leaves and comes back shows its poster until the player draws again.
    again({ ...STATES.activeAutoplay, active: false });
    expect(posterDrawn(root)).toBe(true);
    again(STATES.activeAutoplay);
    expect(posterDrawn(root)).toBe(true);
  });

  it('leaving releases the player', () => {
    const { again } = draw(STATES.activeAutoplay);
    // Paused by a press, then the cell leaves.
    press(STATES.activeAutoplay, 'media');
    expect(calls().at(-1)).toMatchObject({ op: 'update', playing: false });
    again({ ...STATES.activeAutoplay, active: false });
    expect(calls().at(-1)).toEqual({ op: 'unmount', itemId: CLIP });
    expect(part(STATES.activeAutoplay, 'surface')).toBeNull();
    expect(part(STATES.activeAutoplay, 'mute')).toBeNull();
    expect(part(STATES.activeAutoplay, 'play')).toBeNull();
    // What the cell remembered is gone: a later activation autoplays again.
    again(STATES.activeAutoplay);
    expect(calls().at(-1)).toEqual({ op: 'mount', itemId: CLIP, muted: true, playing: true });
    expect(part(STATES.activeAutoplay, 'play')).toBeNull();
    // Another video in the same cell starts at rest as well.
    press(STATES.activeAutoplay, 'media');
    again({ ...STATES.activeAutoplay, source: { key: 'another-clip', url: '/another.webm' } });
    expect(calls().at(-1)).toEqual({
      op: 'mount',
      itemId: 'another-clip',
      muted: true,
      playing: true,
    });
  });

  it('a press toggles play on the post page', () => {
    draw(STATES.activeAutoplay);
    press(STATES.activeAutoplay, 'media');
    expect(calls().at(-1)).toEqual({ op: 'update', itemId: CLIP, muted: true, playing: false });
    expect(part(STATES.activeAutoplay, 'play')).not.toBeNull();
    press(STATES.activeAutoplay, 'media');
    expect(calls().at(-1)).toEqual({ op: 'update', itemId: CLIP, muted: true, playing: true });
    expect(part(STATES.activeAutoplay, 'play')).toBeNull();
    // With autoplay off the first press plays.
    draw(STATES.autoplayOff);
    press(STATES.autoplayOff, 'media');
    expect(calls().at(-1)).toMatchObject({ op: 'update', playing: true });
    press(STATES.autoplayOff, 'media');
    expect(calls().at(-1)).toMatchObject({ op: 'update', playing: false });
  });

  it('the focused state draws the ring inside the box, which cuts what leaves it', () => {
    for (const theme of ['light', 'dark'] as const) {
      const { root } = draw(STATES.activeAutoplay, { theme });
      const ring = (): HTMLElement | null =>
        screen.queryByTestId(`${STATES.activeAutoplay.testID}-focus-ring`);
      expect(root.style.overflow).toBe('hidden');
      expect(ring()).toBeNull();
      const media = part(STATES.activeAutoplay, 'media');
      if (media === null) {
        throw new Error('the player draws no press target');
      }
      fireEvent.focus(media);
      const drawn = ring();
      expect(drawn).not.toBeNull();
      // The ring of the focus color, inside the box's edge by the ring's width and its gap.
      expect(drawn?.style.outlineStyle).toBe('solid');
      expect(drawn?.style.outlineWidth).toBe(`${String(rule.focus)}px`);
      expect(drawn?.style.outlineColor).toBe(written(color[theme].focusRing));
      expect(drawn?.style.outlineOffset).toBe(`${String(-(rule.focus + rule.focusGap))}px`);
      // It takes no press, no screen reader meets it, and the controls are not inside it.
      expect(window.getComputedStyle(drawn as HTMLElement).pointerEvents).toBe('none');
      expect(drawn?.getAttribute('aria-hidden')).toBe('true');
      expect(root.contains(drawn)).toBe(true);
      expect(drawn?.contains(part(STATES.activeAutoplay, 'mute'))).toBe(false);
      fireEvent.blur(media);
      expect(ring()).toBeNull();
    }
  });

  it('contain, never cropped', () => {
    for (const state of ['activeAutoplay', 'landscape'] as const) {
      draw(STATES[state]);
      expect(surfaces.props.at(-1)?.['contentFit'], state).toBe('contain');
      expect(images.props.at(-1)?.['contentFit'], state).toBe('contain');
    }
  });
});
