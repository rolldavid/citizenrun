import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import type * as ReactNative from 'react-native';
import type * as GestureHandler from 'react-native-gesture-handler';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { hapticsFake } from '@/test/platform/haptics';
import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, fixed, radius, rule, space } from '@/ui/tokens';

import { Cropper } from './cropper';
import type { CropperProps } from './cropper';
import { GROUND, PREVIEW, STATES } from './cropper.fixtures';

// The image library draws nothing in jsdom. The stand-in keeps the props the photo is drawn with.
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
// The cropper draws no icon, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('the cropper loads no asset');
  },
}));

// The props each View receives: jsdom lays nothing out, and the page does not carry the
// accessibility value and actions of the stage.
const drawn = vi.hoisted(() => {
  const state: { views: Record<string, unknown>[] } = { views: [] };
  return state;
});

vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactNative>();
  return {
    ...actual,
    View: (props: ReactNative.ViewProps): ReactElement => {
      drawn.views.push({ ...props });
      return createElement(actual.View, props);
    },
  };
});

// The cropper's pan and pinch, as the library is handed them.
const found = vi.hoisted(() => {
  const state: { pan: PanGesture | null; pinch: PinchGesture | null } = { pan: null, pinch: null };
  return state;
});

vi.mock('react-native-gesture-handler', async (importOriginal) => {
  const actual = await importOriginal<typeof GestureHandler>();
  return {
    ...actual,
    usePanGesture: (config: Parameters<typeof actual.usePanGesture>[0]): PanGesture => {
      const pan = actual.usePanGesture(config);
      found.pan = pan;
      return pan;
    },
    usePinchGesture: (config: Parameters<typeof actual.usePinchGesture>[0]): PinchGesture => {
      const pinch = actual.usePinchGesture(config);
      found.pinch = pinch;
      return pinch;
    },
  };
});

type PanGesture = GestureHandler.PanGesture;
type PinchGesture = GestureHandler.PinchGesture;
type PanGestureActiveEvent = GestureHandler.PanGestureActiveEvent;
type PinchGestureActiveEvent = GestureHandler.PinchGestureActiveEvent;
type Crop = Parameters<CropperProps['onChange']>[0];
type StateName = keyof typeof STATES;

const STATE_NAMES = ['square', 'portrait', 'wide', 'tall', 'restored'] as const;

const ALL: Readonly<Record<StateName, CropperProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
/** The width the stage is laid out at: the 4:5 fixture photo is a third of its pixels there. */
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

/** The props the stage received last. */
function stageProps(testID: string): Record<string, unknown> {
  const stage = drawn.views.findLast(
    (each) => each['testID'] === testID && typeof each['onLayout'] === 'function',
  );
  if (stage === undefined) {
    throw new Error(`the cropper ${testID} is not drawn`);
  }
  return stage;
}

/** Lays the stage out, as the page would. */
function layOut(testID: string, width = WIDTH): void {
  const onLayout = stageProps(testID)['onLayout'];
  if (typeof onLayout !== 'function') {
    throw new Error(`the cropper ${testID} is not laid out`);
  }
  act(() => {
    onLayout({ nativeEvent: { layout: { x: 0, y: 0, width, height: width * 1.25 } } });
  });
}

type Drawn = { stage: HTMLElement; onChange: ReturnType<typeof vi.fn<CropperProps['onChange']>> };

/** Renders one cropper, in place of whatever was drawn before, and lays its stage out. */
function draw(
  props: CropperProps,
  options: RenderWithProvidersOptions = {},
  width: number | null = WIDTH,
): Drawn {
  cleanup();
  drawn.views = [];
  images.props = [];
  found.pan = null;
  found.pinch = null;
  const onChange = vi.fn<CropperProps['onChange']>();
  renderWithProviders(<Cropper {...props} onChange={onChange} />, options);
  if (width !== null) {
    layOut(props.testID, width);
  }
  return { stage: screen.getByTestId(props.testID), onChange };
}

/** The crops reported so far, oldest first. */
function reports(onChange: Drawn['onChange']): Crop[] {
  return onChange.mock.calls.map(([crop]) => crop);
}

/** What a worklet sends the JS thread arrives as a job of its own, after the code that asked. */
async function answer(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

function pan(): PanGesture {
  if (found.pan === null) {
    throw new Error('no cropper is drawn');
  }
  return found.pan;
}

function pinch(): PinchGesture {
  if (found.pinch === null) {
    throw new Error('no cropper is drawn');
  }
  return found.pinch;
}

/** A pan event of a finger that moved by `changeX` and `changeY` since the last one. */
function moved(changeX: number, changeY: number): PanGestureActiveEvent {
  return {
    handlerTag: 1,
    numberOfPointers: 1,
    translationX: changeX,
    translationY: changeY,
    changeX,
    changeY,
    velocityX: 0,
    velocityY: 0,
    x: 180,
    y: 225,
    absoluteX: 180,
    absoluteY: 400,
  } as PanGestureActiveEvent; // the fields the cropper reads, and the place of the finger
}

/** A pinch event of two fingers that spread by `scaleChange` since the last one. */
function spread(scaleChange: number): PinchGestureActiveEvent {
  return {
    handlerTag: 2,
    numberOfPointers: 2,
    scale: scaleChange,
    scaleChange,
    focalX: 180,
    focalY: 225,
    velocity: 0,
  } as PinchGestureActiveEvent; // the fields the cropper reads, and the middle of the fingers
}

/** The worklet a gesture runs as it moves. */
function updateOf(gesture: { config: { onUpdate?: unknown } }): (event: unknown) => void {
  const update = gesture.config.onUpdate;
  if (typeof update !== 'function') {
    throw new Error('the gesture has no update worklet');
  }
  return (event) => {
    update(event);
  };
}

/** A finger goes down and moves in the given steps, without letting go. */
function dragBy(...steps: readonly (readonly [number, number])[]): void {
  const update = updateOf(pan());
  act(() => {
    pan().config.onBegin?.(moved(0, 0));
    pan().config.onActivate?.(moved(0, 0));
    for (const [changeX, changeY] of steps) {
      update(moved(changeX, changeY));
    }
  });
}

async function letGo(): Promise<void> {
  act(() => {
    pan().config.onDeactivate?.({ ...moved(0, 0), canceled: false });
  });
  await answer();
}

/** Two fingers spread in the given steps, without letting go. */
function pinchBy(...steps: readonly number[]): void {
  const update = updateOf(pinch());
  act(() => {
    for (const scaleChange of steps) {
      update(spread(scaleChange));
    }
  });
}

beforeEach(() => {
  hapticsFake.reset();
  // Each test is its own moment: a haptic is never dropped for following another test's closely.
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3_600_000 * Math.random() + 3_600_000);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Cropper', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const props = ALL[state];
          const { stage, onChange } = draw(props, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          // The stage is the full width, four by five, with square corners, and cuts what leaves it.
          expect(stage.style.width, name).toBe('100%');
          expect(stage.getAttribute('style') ?? '', name).toMatch(/aspect-ratio: ?0\.8\b/);
          expect(stage.style.overflow, name).toBe('hidden');
          expect(stage.style.borderRadius, name).toBe(`${String(radius.none)}px`);
          // The photo is drawn whole, as large as covers the frame, and never by its own crop.
          expect(images.props.at(-1)?.['source'], name).toEqual({ uri: props.image.uri });
          expect(images.props.at(-1)?.['contentFit'], name).toBe('fill');
          const photo = screen.getByTestId(`${props.testID}-photo`);
          const frameHeight = props.ratio === 'square' ? WIDTH : WIDTH * 1.25;
          const cover = Math.max(WIDTH / props.image.width, frameHeight / props.image.height);
          expect(Number.parseFloat(photo.style.width), name).toBeCloseTo(
            props.image.width * cover,
            3,
          );
          expect(Number.parseFloat(photo.style.height), name).toBeCloseTo(
            props.image.height * cover,
            3,
          );
          // The frame is one white hairline with square corners, as wide as the stage.
          const frame = screen.getByTestId(`${props.testID}-frame`);
          expect(frame.style.borderWidth, name).toBe(`${String(rule.hairline)}px`);
          expect(frame.style.borderColor, name).toBe(written(fixed.cropFrame));
          expect(frame.style.borderRadius, name).toBe(`${String(radius.none)}px`);
          expect(frame.style.height, name).toBe(`${String(frameHeight)}px`);
          expect(frame.style.top, name).toBe(`${String((WIDTH * 1.25 - frameHeight) / 2)}px`);
          // What is outside a square frame is under the scrim; a 4:5 frame is the whole stage.
          const bands = [...stage.children].filter(
            (part): part is HTMLElement =>
              part instanceof HTMLElement &&
              part.style.backgroundColor === written(color[theme].scrim),
          );
          expect(bands, name).toHaveLength(props.ratio === 'square' ? 2 : 0);
          for (const band of bands) {
            expect(band.style.height, name).toBe(`${String((WIDTH * 0.25) / 2)}px`);
          }
          // The crop was reported once, inside the photo.
          expect(onChange, name).toHaveBeenCalledTimes(1);
          const crop = reports(onChange)[0];
          expect(crop?.x ?? -1, name).toBeGreaterThanOrEqual(0);
          expect((crop?.x ?? 0) + (crop?.width ?? 0), name).toBeLessThanOrEqual(props.image.width);
          expect((crop?.y ?? 0) + (crop?.height ?? 0), name).toBeLessThanOrEqual(
            props.image.height,
          );
          // The ratio control is under the stage, a step of 16 away.
          const control = screen.getByRole('radiogroup');
          expect(
            stage.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING,
            name,
          ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
          expect(control.closest<HTMLElement>('[style*="margin-top"]')?.style.marginTop, name).toBe(
            `${String(space.x4)}px`,
          );
        }
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
  });

  it('the fixtures hold the five states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(STATES.square).toMatchObject({ ratio: 'square', image: { width: 1080, height: 1350 } });
    expect(STATES.portrait).toMatchObject({ ratio: 'portrait', image: STATES.square.image });
    expect(STATES.wide.ratio).toBe('square');
    expect(STATES.wide.image.width / STATES.wide.image.height).toBeCloseTo(16 / 9, 2);
    expect(STATES.tall.ratio).toBe('portrait');
    expect(STATES.tall.image.width / STATES.tall.image.height).toBeCloseTo(9 / 16, 2);
    // The lower right quarter of the 4:5 photo, which is zoom 2.
    expect(STATES.restored.initialCrop).toEqual({ x: 540, y: 675, width: 540, height: 675 });
    expect(STATES.restored.ratio).toBe('portrait');
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const { stage } = draw(ALL[state]);
      expect(stage.getAttribute('aria-label'), state).toBe('Crop area');
      expect(screen.getByRole('slider', { name: 'Crop area' }), state).toBe(stage);
      expect(screen.getByRole('radiogroup', { name: 'Crop shape' }), state).toBeTruthy();
      // The photo is for the eye: the stage carries the name.
      expect(
        screen.getByTestId(`${ALL[state].testID}-photo`).closest('[aria-hidden="true"]'),
        state,
      ).not.toBeNull();
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      const { stage } = draw(props);
      expect(props.testID, state).toMatch(TEST_ID);
      expect(props.testID, state).toBe(`gallery.cropper-${kebab(state)}`);
      expect(stage.getAttribute('data-testid'), state).toBe(props.testID);
      for (const cell of screen.getAllByRole('radio')) {
        expect(cell.getAttribute('data-testid') ?? '', state).toMatch(TEST_ID);
      }
    }
  });

  it('respects reduced motion', () => {
    // The photo follows the finger and a key in one frame, with reduced motion or without.
    const seen: Crop[][] = [];
    for (const reducedMotion of [true, false]) {
      const { stage, onChange } = draw(STATES.square, { reducedMotion });
      fireEvent.keyDown(stage, { key: 'ArrowDown' });
      fireEvent.keyDown(stage, { key: '+' });
      seen.push(reports(onChange));
      for (const part of [stage, ...stage.querySelectorAll<HTMLElement>('*')]) {
        expect(part.style.transition).toBe('');
        expect(part.style.animationName).toBe('');
      }
    }
    expect(seen[0]).toHaveLength(3);
    expect(seen[0]).toEqual(seen[1]);
  });

  it('reports the starting crop', () => {
    // Nothing is known before the stage is measured, so nothing is reported and nothing is drawn.
    const before = draw(STATES.square, {}, null);
    expect(before.onChange).not.toHaveBeenCalled();
    expect(screen.queryByTestId('gallery.cropper-square-photo')).toBeNull();
    layOut(STATES.square.testID);
    // The 4:5 photo under a square: the centered square of its pixels, once.
    expect(reports(before.onChange)).toEqual([{ x: 0, y: 135, width: 1080, height: 1080 }]);

    // A parent that draws again with the same photo is told nothing new.
    cleanup();
    const onChange = vi.fn<CropperProps['onChange']>();
    const view = renderWithProviders(<Cropper {...STATES.square} onChange={onChange} />);
    layOut(STATES.square.testID);
    expect(onChange).toHaveBeenCalledTimes(1);
    const again = vi.fn<CropperProps['onChange']>();
    view.rerender(
      <Cropper {...STATES.square} image={{ ...STATES.square.image }} onChange={again} />,
    );
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(again).not.toHaveBeenCalled();
    // A new photo starts again.
    view.rerender(<Cropper {...STATES.square} image={STATES.wide.image} onChange={again} />);
    expect(reports(again)).toEqual([
      {
        x: (STATES.wide.image.width - STATES.wide.image.height) / 2,
        y: 0,
        width: STATES.wide.image.height,
        height: STATES.wide.image.height,
      },
    ]);
  });

  it('a pan ends with one report', async () => {
    const { onChange } = draw(STATES.square);
    onChange.mockClear();
    // 40 points down, in two steps: at a third of a point to the pixel, 120 pixels of the photo.
    dragBy([0, 25], [0, 15]);
    await answer();
    // React hears nothing while the finger moves.
    expect(onChange).not.toHaveBeenCalled();
    await letGo();
    expect(reports(onChange)).toEqual([{ x: 0, y: 15, width: 1080, height: 1080 }]);

    // The photo cannot leave the frame: a long drag stops at its edge, and sideways it has no room.
    onChange.mockClear();
    dragBy([500, 500]);
    await letGo();
    expect(reports(onChange)).toEqual([{ x: 0, y: 0, width: 1080, height: 1080 }]);

    // A pinch scales it about the middle of the frame, and ends with one report too.
    onChange.mockClear();
    dragBy([0, -45]);
    await letGo();
    onChange.mockClear();
    act(() => {
      pinch().config.onBegin?.(spread(1));
      pinch().config.onActivate?.(spread(1));
    });
    pinchBy(1.25, 1.6);
    await answer();
    expect(onChange).not.toHaveBeenCalled();
    act(() => {
      pinch().config.onDeactivate?.({ ...spread(1), canceled: false });
    });
    await answer();
    expect(reports(onChange)).toEqual([{ x: 270, y: 405, width: 540, height: 540 }]);
    // And never past the most zoom.
    onChange.mockClear();
    pinchBy(50);
    act(() => {
      pinch().config.onDeactivate?.({ ...spread(1), canceled: false });
    });
    await answer();
    expect(reports(onChange)).toEqual([{ x: 405, y: 540, width: 270, height: 270 }]);
  });

  it('the ratio control', () => {
    const onRatioChange = vi.fn();
    cleanup();
    drawn.views = [];
    const onChange = vi.fn<CropperProps['onChange']>();
    const view = renderWithProviders(
      <Cropper {...STATES.square} onChange={onChange} onRatioChange={onRatioChange} />,
    );
    layOut(STATES.square.testID);
    const control = screen.getByRole('radiogroup', { name: 'Crop shape' });
    const cells = within(control).getAllByRole('radio');
    expect(cells).toEqual([
      within(control).getByRole('radio', { name: 'Square' }),
      within(control).getByRole('radio', { name: '4:5' }),
    ]);
    expect(cells.map((cell) => cell.getAttribute('aria-checked'))).toEqual(['true', 'false']);
    expect(cells.map((cell) => cell.getAttribute('data-testid'))).toEqual([
      'gallery.cropper-square-ratio-square',
      'gallery.cropper-square-ratio-portrait',
    ]);
    const portrait = cells[1];
    if (portrait === undefined) throw new Error('no 4:5 cell');
    fireEvent.click(portrait);
    expect(onRatioChange.mock.calls).toEqual([['portrait']]);
    expect(hapticsFake.calls).toEqual([{ method: 'selection' }]);
    // The caller holds the ratio: nothing changes until it is handed back.
    expect(onChange).toHaveBeenCalledTimes(1);

    // The new frame keeps the zoom and brings the view inside: one report, here the whole photo.
    view.rerender(
      <Cropper
        {...STATES.square}
        ratio="portrait"
        onChange={onChange}
        onRatioChange={onRatioChange}
      />,
    );
    expect(reports(onChange).slice(1)).toEqual([{ x: 0, y: 0, width: 1080, height: 1350 }]);
    expect(
      within(screen.getByRole('radiogroup'))
        .getAllByRole('radio')
        .map((cell) => cell.getAttribute('aria-checked')),
    ).toEqual(['false', 'true']);
  });

  it('keys move and zoom on the web', () => {
    const { stage, onChange } = draw(STATES.wide);
    const { width, height } = STATES.wide.image;
    // The wide photo under a square: its middle square, with room to move sideways.
    expect(reports(onChange)).toEqual([{ x: (width - height) / 2, y: 0, width: height, height }]);
    expect(stage.getAttribute('tabindex')).toBe('0');
    onChange.mockClear();

    // fireEvent gives back false when the key's own effect, a scroll of the page, was stopped.
    expect(fireEvent.keyDown(stage, { key: 'ArrowLeft' })).toBe(false);
    expect(fireEvent.keyDown(stage, { key: '+' })).toBe(false);
    const [afterArrow, afterPlus] = reports(onChange);
    expect(reports(onChange)).toHaveLength(2);
    // The photo went left by a hundredth of its width, so the frame covers pixels further right.
    expect(afterArrow).toEqual({
      x: Math.round((width - height) / 2 + width * 0.01),
      y: 0,
      width: height,
      height,
    });
    // Then the zoom grew by a tenth: a smaller square of pixels.
    expect(afterPlus?.width).toBe(Math.round(height / 1.1));
    expect(afterPlus?.height).toBe(Math.round(height / 1.1));

    // Minus undoes it, and at zoom 1 changes nothing more.
    fireEvent.keyDown(stage, { key: '-' });
    fireEvent.keyDown(stage, { key: '-' });
    const last = reports(onChange).at(-1);
    expect(last?.width).toBe(height);

    // Another key, or one held with a system key, is not the cropper's.
    const count = onChange.mock.calls.length;
    expect(fireEvent.keyDown(stage, { key: 'Enter' })).toBe(true);
    expect(fireEvent.keyDown(stage, { key: 'Tab' })).toBe(true);
    expect(fireEvent.keyDown(stage, { key: '+', ctrlKey: true })).toBe(true);
    expect(fireEvent.keyDown(stage, { key: 'ArrowLeft', metaKey: true })).toBe(true);
    expect(fireEvent.keyDown(stage, { key: 'ArrowLeft', altKey: true })).toBe(true);
    expect(onChange).toHaveBeenCalledTimes(count);
  });

  it('adjustable for screen readers', () => {
    const { stage, onChange } = draw(STATES.square);
    const props = stageProps(STATES.square.testID);
    expect(props['accessibilityRole']).toBe('adjustable');
    expect(props['aria-label']).toBe('Crop area');
    expect(props['accessibilityHint']).toBe(
      'Move the photo with the arrow keys. Zoom with plus and minus.',
    );
    expect(props['accessibilityValue']).toEqual({ min: 1, max: 4, now: 1 });
    expect(props['accessibilityActions']).toEqual([{ name: 'increment' }, { name: 'decrement' }]);
    // On the web it is a slider with the same name and value.
    expect(stage.getAttribute('role')).toBe('slider');
    expect(stage.getAttribute('aria-valuemin')).toBe('1');
    expect(stage.getAttribute('aria-valuemax')).toBe('4');
    expect(stage.getAttribute('aria-valuenow')).toBe('1');

    const dispatch = props['onAccessibilityAction'];
    if (typeof dispatch !== 'function') {
      throw new Error('the stage takes no action');
    }
    onChange.mockClear();
    act(() => {
      dispatch({ nativeEvent: { actionName: 'increment' } });
    });
    // One step in: a tenth more zoom, about the middle.
    expect(reports(onChange)).toEqual([
      {
        x: Math.round((1080 - 1080 / 1.1) / 2),
        y: Math.round((1350 - 1080 / 1.1) / 2),
        width: Math.round(1080 / 1.1),
        height: Math.round(1080 / 1.1),
      },
    ]);
    expect(stageProps(STATES.square.testID)['accessibilityValue']).toEqual({
      min: 1,
      max: 4,
      now: 1.1,
    });
    expect(stage.getAttribute('aria-valuenow')).toBe('1.1');
    // And one step out is the start again.
    const back = stageProps(STATES.square.testID)['onAccessibilityAction'];
    if (typeof back !== 'function') {
      throw new Error('the stage takes no action');
    }
    act(() => {
      back({ nativeEvent: { actionName: 'decrement' } });
    });
    expect(reports(onChange).at(-1)).toEqual({ x: 0, y: 135, width: 1080, height: 1080 });
    expect(stage.getAttribute('aria-valuenow')).toBe('1');
  });

  it('restores a crop', () => {
    const { stage, onChange } = draw(STATES.restored);
    const first = reports(onChange)[0];
    expect(onChange).toHaveBeenCalledTimes(1);
    for (const side of ['x', 'y', 'width', 'height'] as const) {
      expect(
        Math.abs((first?.[side] ?? Number.NaN) - STATES.restored.initialCrop[side]),
        side,
      ).toBeLessThanOrEqual(1);
    }
    // A quarter of the photo is twice the size.
    expect(stage.getAttribute('aria-valuenow')).toBe('2');
    // Without an earlier crop the same photo starts whole.
    expect(reports(draw(STATES.portrait).onChange)).toEqual([
      { x: 0, y: 0, width: 1080, height: 1350 },
    ]);
  });

  it('a stage that changes width keeps the crop', () => {
    // An earlier crop off the middle and clear of every edge: a photo that was moved and enlarged.
    const earlier = { x: 235, y: 1372, width: 1500, height: 1875 };
    const props: CropperProps = {
      ...STATES.portrait,
      image: { ...STATES.portrait.image, width: 3000, height: 4000 },
      initialCrop: earlier,
    };
    for (const [from, to] of [
      [240, 294],
      [402, 294],
      [360, 402],
    ] as const) {
      const { stage, onChange } = draw(props, {}, from);
      expect(reports(onChange), `at ${String(from)}`).toEqual([earlier]);
      // The stage is laid out again, narrower or wider: the same rectangle of the photo is under
      // the frame, at the same zoom.
      layOut(props.testID, to);
      expect(reports(onChange).at(-1), `${String(from)} to ${String(to)}`).toEqual(earlier);
      expect(stage.getAttribute('aria-valuenow'), `${String(from)} to ${String(to)}`).toBe('2');
      // And back: nothing was lost on the way.
      layOut(props.testID, from);
      expect(reports(onChange).at(-1), `${String(to)} to ${String(from)}`).toEqual(earlier);
    }

    // A photo that was moved by hand keeps its place as well.
    const { onChange } = draw(STATES.wide);
    const before = reports(onChange).at(-1);
    layOut(STATES.wide.testID, 240);
    expect(reports(onChange).at(-1)).toEqual(before);
  });

  it('nothing on the photo', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      const { stage } = draw(props);
      // No words and no control in the stage: the photo, the scrim and the frame's line.
      expect(stage.textContent, state).toBe('');
      expect(
        stage.querySelector('svg, button, a, input, [role="button"], [tabindex]'),
        state,
      ).toBeNull();
      expect(stage.querySelectorAll('[data-photo]'), state).toHaveLength(1);
      // The frame is a line and nothing more: no fill, no corners, no handles.
      const frame = screen.getByTestId(`${props.testID}-frame`);
      expect(frame.childElementCount, state).toBe(0);
      expect(frame.style.backgroundColor, state).toBe('');
      // Nothing in it takes the pointer from the stage.
      for (const part of stage.children) {
        expect(window.getComputedStyle(part).pointerEvents, state).toBe('none');
      }
    }
  });
});
