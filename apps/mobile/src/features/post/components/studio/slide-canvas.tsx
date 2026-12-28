import { layoutSlide, SLIDE, slideCaretAt } from '@citizenrun/cards/slide';
import type { SlideItemLayout } from '@citizenrun/cards/slide';
import type { TFunction } from '@citizenrun/shared';
import { isSlideSticker, slideColorsFor } from '@citizenrun/shared/slide';
import type { SlideBackgroundId, SlideBox, SlideRatio } from '@citizenrun/shared/slide';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JSX, ReactNode, RefObject } from 'react';
import { View } from 'react-native';
import type { AccessibilityActionEvent, ViewInstance, ViewStyle } from 'react-native';
import { GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated from 'react-native-reanimated';

import type { CreateMediaItem, StudioSlide } from '@/features/post/view-models/create.types';
import type { StudioBox } from '@/features/post/view-models/slide-draft';
import {
  CROP_MAX_ZOOM,
  cropRect,
  isCropKey,
  keyStep,
  moveView,
  zoomView,
} from '@/ui/components/cropper-geometry';
import type { CropView } from '@/ui/components/cropper-geometry';
import { Text } from '@/ui/components/text';
import { focusRingStyle } from '@/ui/focus';
import { motion, useFade } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { fixed, gesture as timing, radius, rule, size, space } from '@/ui/tokens';

import { FOCUS_REST } from '../use-stage-focus';
import { cursorFor } from './box-geometry';
import type { BoxPlace } from './box-geometry';
import { useLiveBox, useLivePhoto } from './live-box';
import { byKeyboard } from './by-keyboard';
import { pageElement } from './page-element';
import { PhotoLayer, photoView, Thirds } from './photo-layer';
import { Bin, DegreeChip, Guide, SelectionFrame, TurnGuide } from './selection-frame';
import { SlideBoxStop, SlideBoxView } from './slide-box';
import { SlidePicture } from './slide-picture';
import { layoutTyped, TypingField } from './typing-field';
import type { StepBox, StepName } from './use-box-steps';
import { SizeRail } from './size-rail';
import { useStageGestures } from './use-stage-gestures';
import type { BoxDraft, StageBox, StageShown } from './use-stage-gestures';

type Crop = NonNullable<CreateMediaItem['crop']>;

/** A finger, a pointer, or the keyboard. */
export type StageHand = 'touch' | 'mouse' | 'keys';

export type SlideCanvasProps = {
  slide: StudioSlide;
  ratio: SlideRatio;
  /** The ground the canvas stands on, and the canvas in its middle. */
  stage: { width: number; height: number };
  canvas: { width: number; height: number };
  /** The accessible name of the slide. */
  label: string;
  selectedBoxId: string | null;
  typingBoxId: string | null;
  /**
   * While a box is typed in: null leaves it where it is on the slide, and a height puts it upright
   * in the middle of the free room, with the other boxes gone (MO-text-focus).
   */
  typingRoom: number | null;
  /** False while nothing may change. */
  enabled: boolean;
  /** Escape clears the selection and ends typing here; in a dialog the dialog hears the key. */
  hearsEscape: boolean;
  /** True while a question stands over the studio: what is typed has the focus again after it. */
  waits: boolean;
  onSelectBox: (id: string | null) => void;
  onBoxChange: (id: string, patch: Partial<SlideBox>) => void;
  onStep: StepBox;
  /** The sticker that was just put on the slide, which lands on it. */
  arrivedId: string | null;
  /** What the person works with. Under a finger nothing is drawn round what it holds. */
  hand: StageHand;
  onHand: (hand: StageHand) => void;
  /** True from the moment a hand takes something until it lets go. */
  onHeld: (held: boolean) => void;
  onRaiseBox: (id: string) => void;
  onStartTyping: (id: string) => void;
  onEndTyping: () => void;
  onRemoveBox: (id: string) => void;
  onAddBox: (() => void) | null;
  onCropChange: (crop: Crop) => void;
  /** The corner of the slide's picture: none where it runs from edge to edge. */
  corner: number;
  /** What floats on the slide: gone while a hand is on it, and while it is typed on. */
  tools: ReactNode;
  /** Escape on a selected box, where the canvas hears it. */
  onEscape: () => void;
  /** The slide itself, which holds the focus when nothing on it does. */
  surface: RefObject<ViewInstance | null>;
  /** Draws a moment of a gesture as it is, for a still. */
  shownStill?: StageShown;
  t: TFunction;
  testID: string;
};

// A drag moves what is under it and selects nothing on the page: a web style that React Native's
// types leave out.
const NO_SELECTION = { userSelect: 'none' } as ViewStyle;
const ROOT: ViewStyle = { alignSelf: 'center' };
const COVER: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
const CANVAS: ViewStyle = { position: 'absolute', overflow: 'hidden' };
const CENTRED: ViewStyle = { alignItems: 'center', justifyContent: 'center', padding: space.x6 };
/** The bin stands this far above the canvas's lower edge. */
const BIN_FROM_EDGE = space.x4 + size.studioBin / 2;
const NONE: ReadonlySet<string> = new Set();
/** Ends a touch with the finger: no press of a mouse comes after it. */
const endTouch = (event: Event): void => {
  // A browser that has moved something with the finger lets nobody end its touch, and sends no press.
  if (event.cancelable) event.preventDefault();
};

/** What two presses on a photo enlarge it to; two more bring it back to filling the frame. */
const DOUBLE_ZOOM = 2;
/** How near the second of two presses is to the first. */
const DOUBLE_NEAR = size.target / 2;

/** The steps a screen reader can ask of a box on a phone, in the panel's order. */
const ACTION_STEPS: readonly StepName[] = [
  'moveLeft',
  'moveRight',
  'moveUp',
  'moveDown',
  'larger',
  'smaller',
  'wider',
  'narrower',
  'turnLeft',
  'turnRight',
  'centre',
  'straighten',
];

function actionsOf(t: TFunction, sticker: boolean): readonly { name: string; label: string }[] {
  return [
    { name: 'moveLeft', label: t('post:studio.step.moveLeft') },
    { name: 'moveRight', label: t('post:studio.step.moveRight') },
    { name: 'moveUp', label: t('post:studio.step.moveUp') },
    { name: 'moveDown', label: t('post:studio.step.moveDown') },
    { name: 'larger', label: t('post:studio.step.larger') },
    { name: 'smaller', label: t('post:studio.step.smaller') },
    { name: 'turnLeft', label: t('post:studio.step.turnLeft') },
    { name: 'turnRight', label: t('post:studio.step.turnRight') },
    { name: 'centre', label: t('post:studio.centre') },
    { name: 'straighten', label: t('post:studio.straighten') },
    { name: 'raise', label: t('post:studio.bringToFront') },
    ...(sticker
      ? [{ name: 'remove', label: t('post:studio.removeSticker') }]
      : [
          { name: 'wider', label: t('post:studio.step.wider') },
          { name: 'narrower', label: t('post:studio.step.narrower') },
          { name: 'edit', label: t('post:studio.editText') },
          { name: 'remove', label: t('post:studio.removeText') },
        ]),
  ];
}

/** The step a key asks of a focused box; null for a key that is no step. */
export function stepForKey(key: string, shift: boolean): StepName | null {
  switch (key) {
    case 'ArrowLeft':
      return 'moveLeft';
    case 'ArrowRight':
      return 'moveRight';
    case 'ArrowUp':
      return 'moveUp';
    case 'ArrowDown':
      return 'moveDown';
    case '+':
    case '=':
      return 'larger';
    case '-':
      return 'smaller';
    case 'r':
    case 'R':
      return shift ? 'turnLeft' : 'turnRight';
    case '0':
      return 'straighten';
    default:
      return null;
  }
}

/** The tone words take on a background when nobody has chosen one: white, or the darkest ink. */
function wordsOn(background: SlideBackgroundId): 'onMedia' | 'onHighlight' {
  return slideColorsFor(background, 'none')[0] === 'white' ? 'onMedia' : 'onHighlight';
}

/** The slide that was in view, over the one that is, while it fades (MO-slide-change). */
function Leaving({
  slide,
  ratio,
  width,
  onGone,
}: {
  slide: StudioSlide;
  ratio: SlideRatio;
  width: number;
  onGone: () => void;
}): JSX.Element {
  const [going, setGoing] = useState(false);
  const fade = useFade(!going);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      setGoing(true);
    });
    const timer = setTimeout(onGone, motion.duration.fade);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [onGone]);
  return (
    <Animated.View style={[COVER, fade]} pointerEvents="none">
      <SlidePicture slide={slide} ratio={ratio} width={width} />
    </Animated.View>
  );
}

/** The boxes of the slide, and those that were just put back or taken away. */
function useComings(
  slide: StudioSlide,
  dropped: string | null,
): {
  back: ReadonlySet<string>;
  gone: readonly StudioBox[];
} {
  const [seen, setSeen] = useState(slide);
  const [back, setBack] = useState<ReadonlySet<string>>(NONE);
  const [gone, setGone] = useState<readonly StudioBox[]>([]);
  if (seen !== slide) {
    setSeen(slide);
    if (seen.id !== slide.id) {
      setBack(NONE);
      setGone([]);
    } else {
      const had = new Set(seen.boxes.map((box) => box.id));
      const has = new Set(slide.boxes.map((box) => box.id));
      const left = seen.boxes.filter(
        (box) =>
          // What went into the bin is gone from where it stood already.
          !has.has(box.id) && box.id !== dropped && box.text.trim() !== '',
      );
      const came = slide.boxes.filter((box) => !had.has(box.id));
      if (left.length > 0) setGone(left);
      if (came.length > 0) {
        setBack(new Set(came.map((box) => box.id)));
        setGone((before) => before.filter((box) => !has.has(box.id)));
      }
    }
  }
  useEffect(() => {
    if (gone.length === 0) return undefined;
    const timer = setTimeout(() => {
      setGone([]);
    }, motion.duration.fade);
    return () => {
      clearTimeout(timer);
    };
  }, [gone]);
  return { back, gone };
}

/**
 * C-SlideCanvas: one slide at the size it will be posted, made in place. The stage round it takes
 * every press, drag, pinch and twist, so a box at the edge keeps its handles. What a gesture does
 * is on the box at once and in the view-model when it ends. Nothing of the app is on the slide while
 * nothing is selected.
 */
export function SlideCanvas({
  slide,
  ratio,
  stage,
  canvas,
  label,
  selectedBoxId,
  typingBoxId,
  typingRoom,
  enabled,
  hearsEscape,
  waits,
  onSelectBox,
  onBoxChange,
  onStep,
  arrivedId,
  hand,
  onHand,
  onHeld,
  onRaiseBox,
  onStartTyping,
  onEndTyping,
  onRemoveBox,
  onAddBox,
  onCropChange,
  corner,
  tools,
  onEscape,
  surface,
  shownStill,
  t,
  testID,
}: SlideCanvasProps): JSX.Element {
  const theme = useTheme();
  const fingers = hand === 'touch';
  const unit = canvas.width / SLIDE.width;
  const left = Math.round((stage.width - canvas.width) / 2);
  const top = Math.round((stage.height - canvas.height) / 2);
  const origin = useMemo(() => ({ x: left, y: top }), [left, top]);
  const live = useLiveBox();
  const livePhoto = useLivePhoto();
  const opened = slide.boxes.find((box) => box.id === typingBoxId) ?? null;
  const typing = opened === null || isSlideSticker(opened) ? null : opened;
  const [draft, setDraft] = useState<BoxDraft | null>(null);

  // Another slide came into view: the one before it fades over it.
  const [drawn, setDrawn] = useState(slide);
  const [leaving, setLeaving] = useState<StudioSlide | null>(null);
  if (drawn !== slide) {
    setDrawn(slide);
    if (drawn.id !== slide.id) setLeaving(drawn);
  }
  const [dropped, setDropped] = useState<string | null>(null);
  const { back, gone } = useComings(slide, dropped);

  const background = slide.kind === 'text' ? slide.background : null;
  const laid = useMemo(
    () =>
      layoutSlide({
        ratio,
        background,
        boxes: slide.boxes.map((box) =>
          draft?.id === box.id && !isSlideSticker(box)
            ? { ...box, scale: draft.scale, wrap: draft.wrap }
            : box,
        ),
      }).boxes,
    [background, draft, ratio, slide.boxes],
  );
  const placeOf = (box: { id: string }, layout: SlideItemLayout, scale: number): BoxPlace => ({
    id: box.id,
    x: left + layout.cx * unit,
    y: top + layout.cy * unit,
    width: layout.width * scale * unit + 2 * size.studioFrameGap,
    height: layout.height * scale * unit + 2 * size.studioFrameGap,
    turn: layout.rotation,
  });
  const views = slide.boxes.flatMap((box, index) => {
    const layout = laid[index];
    return layout === undefined
      ? []
      : [{ box, layout, place: placeOf(box, layout, layout.scale), index }];
  });
  const selected = views.find((view) => view.box.id === selectedBoxId) ?? null;
  const stageBoxes: StageBox[] = views.map(({ box, layout, place }) => ({
    place,
    scale: box.scale,
    wrap: isSlideSticker(box) ? null : box.wrap,
    units: { width: layout.width, height: layout.height },
    sides: layout.kind === 'text' && layout.lines.length > 1,
  }));

  const view = slide.kind === 'photo' ? photoView(slide, canvas) : null;
  const place = useCallback(
    (next: CropView): void => {
      if (slide.kind === 'photo') onCropChange(cropRect(next, slide, canvas));
    },
    [canvas, onCropChange, slide],
  );

  // The box the keyboard's focus belongs on, after typing and after a drag.
  const [focus, setFocus] = useState<{ id: string; turn: number } | null>(null);
  const giveFocus = useCallback((id: string): void => {
    setFocus((before) => ({ id, turn: (before?.turn ?? 0) + 1 }));
  }, []);
  /** The last focus that the canvas gave: it is not the person's own doing. */
  const given = useRef(0);
  /** The last turn a box has taken the focus for: one that is drawn anew takes it no second time. */
  const taken = useRef(0);
  // Where a press on the words of a box puts the caret, until they are changed.
  const [caret, setCaret] = useState<number | null>(null);
  const [typed, setTyped] = useState(typingBoxId);
  if (typed !== typingBoxId) {
    setTyped(typingBoxId);
    if (typingBoxId === null) setCaret(null);
    if (typed !== null && typed === selectedBoxId) giveFocus(typed);
  }

  const lastPress = useRef({ at: 0, x: 0, y: 0 });
  /** Two presses on one place of a photo zoom in on it, and two more zoom out again. */
  const pressPhoto = (x: number, y: number, now: number): void => {
    if (slide.kind !== 'photo' || view === null) return;
    const before = lastPress.current;
    const twice =
      now - before.at < timing.doubleTapMs && Math.hypot(x - before.x, y - before.y) < DOUBLE_NEAR;
    lastPress.current = { at: twice ? 0 : now, x, y };
    if (!twice) return;
    if (view.zoom > 1) {
      place(zoomView(view, 1, slide, canvas));
      return;
    }
    const away = {
      x: (left + canvas.width / 2 - x) * (DOUBLE_ZOOM - 1),
      y: (top + canvas.height / 2 - y) * (DOUBLE_ZOOM - 1),
    };
    const zoomed = zoomView(view, DOUBLE_ZOOM, slide, canvas);
    place(moveView(zoomed, away.x, away.y, slide, canvas));
  };

  const gestures = useStageGestures({
    enabled: enabled && typing === null,
    pressable: enabled,
    boxes: stageBoxes,
    selectedId: selectedBoxId,
    canvas: { left, top, width: canvas.width, height: canvas.height },
    unit,
    bin: { x: left + canvas.width / 2, y: top + canvas.height - BIN_FROM_EDGE },
    live,
    photo:
      slide.kind === 'photo' && view !== null
        ? {
            live: livePhoto,
            image: { width: slide.width, height: slide.height },
            frame: canvas,
            view,
          }
        : null,
    // A finger writes with one press; a pointer chooses with the first, and writes with the next.
    onPress: ({ boxId, wasSelected, touch, x, y, at }) => {
      onHand(touch ? 'touch' : 'mouse');
      if (typing !== null) {
        // Put down with a finger, nothing is left round it.
        if (touch) onSelectBox(null);
        else onEndTyping();
        return;
      }
      const box = slide.boxes.find((one) => one.id === boxId);
      if (box !== undefined) {
        live.last.set(box.id);
        onRaiseBox(box.id);
        if (isSlideSticker(box)) {
          if (!touch) onSelectBox(box.id);
        } else if (touch || wasSelected) {
          setCaret(slideCaretAt(box, ratio, { x: (x - left) / unit, y: (y - top) / unit }));
          onStartTyping(box.id);
        } else onSelectBox(box.id);
        return;
      }
      if (selectedBoxId !== null) onSelectBox(null);
      else if (slide.kind === 'photo') pressPhoto(x, y, at);
      else if (slide.boxes.length === 0) onAddBox?.();
    },
    onTake: (id, touch) => {
      onHand(touch ? 'touch' : 'mouse');
      if (touch) {
        if (selectedBoxId !== null) onSelectBox(null);
      } else if (id !== selectedBoxId) onSelectBox(id);
      onRaiseBox(id);
    },
    onBoxChange,
    onRemoveBox: (id) => {
      setDropped(id);
      onRemoveBox(id);
    },
    onPlace: place,
    onRelease: (id, touch) => {
      if (!touch) giveFocus(id);
    },
    onDraft: setDraft,
  });
  const shown = shownStill ?? gestures.shown;

  const held = shown.phase !== 'idle';
  useEffect(() => {
    onHeld(held);
  }, [held, onHeld]);
  // A sticker that lands is the one two fingers beside it take.
  useEffect(() => {
    if (arrivedId !== null) live.last.set(arrivedId);
  }, [arrivedId, live]);

  // What only a page has: a wheel, a trackpad's pinch, which a browser reports as one, and a pointer
  // that is over something without a press.
  const [over, setOver] = useState<string | null>(null);
  const page = useRef({
    wheel: gestures.wheel,
    point: (_x: number, _y: number): void => undefined,
  });
  useEffect(() => {
    const element = pageElement(surface.current);
    page.current = {
      wheel: gestures.wheel,
      point: (x, y) => {
        if (element === null || held) return;
        const hit = enabled && typing === null ? gestures.look(x, y) : null;
        const writes = slide.kind === 'text' && slide.boxes.length === 0;
        const ground = slide.kind === 'photo' ? 'grab' : writes ? 'text' : 'default';
        element.style.cursor =
          hit === null ? 'default' : cursorFor(hit, selected?.place.turn ?? 0, ground);
        setOver(hit?.kind === 'box' ? hit.id : null);
      },
    };
  });
  useEffect(() => {
    const element = pageElement(surface.current);
    if (element === null) return undefined;
    const from = (event: MouseEvent): { x: number; y: number } => {
      const { left: x, top: y } = element.getBoundingClientRect();
      return { x: event.clientX - x, y: event.clientY - y };
    };
    const onWheel = (event: WheelEvent): void => {
      const { x, y } = from(event);
      if (page.current.wheel(x, y, event.deltaY)) event.preventDefault();
    };
    const onPointer = (event: PointerEvent): void => {
      if (event.pointerType !== 'mouse') return;
      const { x, y } = from(event);
      page.current.point(x, y);
    };
    const onOut = (): void => {
      setOver(null);
    };
    // After a touch a browser presses once more with a mouse, where the finger was. By then a text
    // may be open for typing and stand elsewhere: that press would take its focus, and the keyboard.
    // The gestures have heard the finger, so it ends with its touch. The box that was pressed is gone
    // from the page by that time, so it is asked itself.
    const onTouch = ({ target }: TouchEvent): void => {
      target?.addEventListener('touchend', endTouch, { once: true, passive: false });
    };
    element.addEventListener('touchstart', onTouch, { passive: true });
    element.addEventListener('wheel', onWheel, { passive: false });
    element.addEventListener('pointermove', onPointer);
    element.addEventListener('pointerleave', onOut);
    return () => {
      element.removeEventListener('touchstart', onTouch);
      element.removeEventListener('wheel', onWheel);
      element.removeEventListener('pointermove', onPointer);
      element.removeEventListener('pointerleave', onOut);
    };
  }, [surface]);

  const onKey = (box: StudioBox, key: string, shift: boolean): boolean => {
    if (!enabled) return false;
    const step = stepForKey(key, shift);
    if (step !== null) {
      onStep(box.id, step, shift && step.startsWith('move'));
      return true;
    }
    switch (key) {
      case 'Enter':
      case ' ':
        if (isSlideSticker(box)) return false;
        setCaret(null);
        onStartTyping(box.id);
        return true;
      case 'Delete':
      case 'Backspace':
        onRemoveBox(box.id);
        return true;
      case 'Escape':
        if (!hearsEscape) return false;
        onEscape();
        return true;
      default:
        return false;
    }
  };
  const focused = typing !== null && typingRoom !== null;
  const others = useFade(!focused);
  // A photo dims behind the words that are typed on it; a color is what its words were chosen for.
  const dim = useFade(typing !== null && slide.kind === 'photo');
  const floats = useFade(!held);
  const hovered = held || typing !== null ? null : views.find(({ box }) => box.id === over);
  const words = (box: StudioBox): string => {
    const text = box.text.trim();
    return text === '' ? t('post:studio.boxEmpty') : text;
  };

  const typingView = ((): JSX.Element | null => {
    if (typing === null) return null;
    const layout = layoutTyped(typing, ratio);
    // In the free room the box is upright and in the middle, and never wider than the screen.
    const widest =
      (stage.width - 2 * space.x3) / (typing.wrap / typing.scale + 2 * SLIDE.padding.x);
    const scale = focused ? Math.min(typing.scale, widest / unit) : typing.scale;
    return (
      <TypingField
        key={typing.id}
        box={typing}
        laid={layout}
        unit={unit}
        scale={scale}
        centre={
          focused
            ? { x: stage.width / 2, y: typingRoom / 2 }
            : { x: left + layout.cx * unit, y: top + layout.cy * unit }
        }
        turn={focused ? 0 : typing.rotation}
        label={words(typing)}
        caret={caret}
        onChange={(text) => {
          setCaret(null);
          onBoxChange(typing.id, { text });
        }}
        onEscape={hearsEscape ? onEndTyping : null}
        onLeave={onEndTyping}
        waits={waits}
        testID={`${testID}-typing`}
      />
    );
  })();

  const binAt = { x: left + canvas.width / 2, y: top + canvas.height - BIN_FROM_EDGE };
  return (
    <GestureHandlerRootView style={[ROOT, stage]}>
      <GestureDetector gesture={gestures.gesture} touchAction="none">
        <View
          ref={surface}
          collapsable={false}
          style={[stage, NO_SELECTION, FOCUS_REST]}
          tabIndex={-1}
          role="group"
          aria-label={label}
          testID={testID}
        >
          <View
            style={[
              CANVAS,
              {
                left,
                top,
                ...canvas,
                borderRadius: corner,
                backgroundColor: theme.color.surface,
              },
            ]}
          >
            {slide.kind === 'photo' && view !== null ? (
              <PhotoLayer slide={slide} frame={canvas} view={view} live={livePhoto} />
            ) : (
              <SlidePicture slide={slide} ratio={ratio} width={canvas.width} words={false} />
            )}
            <Animated.View style={[COVER, others]} pointerEvents="none">
              {views.map(({ box, layout, place: at }) =>
                box.id === typingBoxId || box.text.trim() === '' ? null : (
                  <SlideBoxView
                    key={box.id}
                    box={layout}
                    place={at}
                    live={live}
                    unit={unit}
                    origin={origin}
                    appears={box.id === arrivedId ? 'pop' : back.has(box.id) ? 'in' : null}
                  />
                ),
              )}
              {gone.map((box) => {
                const [layout] = layoutSlide({ ratio, background, boxes: [box] }).boxes;
                return layout === undefined ? null : (
                  <SlideBoxView
                    key={`gone-${box.id}`}
                    box={layout}
                    place={placeOf({ id: '' }, layout, layout.scale)}
                    live={live}
                    unit={unit}
                    origin={origin}
                    appears="out"
                  />
                );
              })}
            </Animated.View>
            <Animated.View
              style={[COVER, { backgroundColor: theme.color.scrim }, dim]}
              pointerEvents="none"
            />
            {slide.kind === 'text' && slide.boxes.length === 0 ? (
              <EmptySlide
                tone={wordsOn(slide.background)}
                label={t('post:studio.pressToWrite')}
                onPress={enabled ? onAddBox : null}
                testID={`${testID}-empty`}
              />
            ) : null}
            {leaving === null ? null : (
              <Leaving
                key={leaving.id}
                slide={leaving}
                ratio={ratio}
                width={canvas.width}
                onGone={() => {
                  setLeaving(null);
                }}
              />
            )}
            <Thirds shown={shown.phase === 'placing'} />
            {shown.guideX === null ? null : (
              <Guide axis="x" at={shown.guideX * unit} testID={`${testID}-guide-v`} />
            )}
            {shown.guideY === null ? null : (
              <Guide axis="y" at={shown.guideY * unit} testID={`${testID}-guide-h`} />
            )}
            {shown.turnSnapped && shown.touch ? (
              <TurnGuide
                live={live}
                length={canvas.width + canvas.height}
                origin={origin}
                testID={`${testID}-guide-turn`}
              />
            ) : null}
            {slide.kind === 'photo' && view !== null ? (
              <PhotoStop
                zoom={view.zoom}
                label={t('common:ui.crop.frame')}
                hint={t('common:ui.crop.hint')}
                focusable={selectedBoxId === null && typing === null}
                onKey={(key) => {
                  if (!enabled || !isCropKey(key)) return false;
                  place(keyStep(view, key, slide, canvas));
                  return true;
                }}
                testID={`${testID}-photo`}
              />
            ) : null}
          </View>
          {typing !== null
            ? null
            : views.map(({ box, layout, place: at, index }) => (
                <SlideBoxStop
                  key={box.id}
                  place={at}
                  live={live}
                  scale={layout.scale}
                  selected={box.id === selectedBoxId && !fingers}
                  fingers={fingers}
                  focusTurn={focus?.id === box.id ? focus.turn : 0}
                  takenRef={taken}
                  label={words(box)}
                  roleLabel={
                    isSlideSticker(box) ? t('post:studio.stickerRole') : t('post:studio.boxRole')
                  }
                  hint={
                    isSlideSticker(box) ? t('post:studio.stickerHint') : t('post:studio.boxHint')
                  }
                  actions={actionsOf(t, isSlideSticker(box))}
                  onFocus={(keys) => {
                    // A press chooses by itself, and a finger chooses nothing.
                    if (!keys) return;
                    if (focus?.id === box.id && given.current !== focus.turn) {
                      given.current = focus.turn;
                      return;
                    }
                    onHand('keys');
                    if (box.id !== selectedBoxId) onSelectBox(box.id);
                  }}
                  onKey={(key, shift) => onKey(box, key, shift)}
                  onAction={(name) => {
                    const step = ACTION_STEPS.find((one) => one === name);
                    if (step !== undefined) onStep(box.id, step);
                    else if (name === 'edit' || name === 'activate') onStartTyping(box.id);
                    else if (name === 'raise') onRaiseBox(box.id);
                    else if (name === 'remove') onRemoveBox(box.id);
                  }}
                  testID={`${testID}-box-${String(index)}`}
                />
              ))}
          {shown.bin ? <Bin over={shown.overBin} {...binAt} testID={`${testID}-bin`} /> : null}
          {hovered === undefined || hovered === null || hovered === selected ? null : (
            <SelectionFrame
              place={hovered.place}
              scale={hovered.layout.scale}
              live={live}
              corners={false}
              testID={`${testID}-over`}
            />
          )}
          {selected === null || typing !== null || fingers || shown.touch ? null : (
            <SelectionFrame
              place={selected.place}
              scale={selected.layout.scale}
              live={live}
              corners={shown.phase !== 'moving'}
              testID={`${testID}-frame`}
            />
          )}
          {selected === null || shown.degrees === null || shown.touch ? null : (
            <DegreeChip
              top={top}
              text={t('post:studio.degrees', { degrees: shown.degrees })}
              snapped={shown.turnSnapped}
            />
          )}
        </View>
      </GestureDetector>
      {typing !== null ? null : (
        <Animated.View
          style={[CANVAS, { left, top, ...canvas }, floats]}
          pointerEvents={shown.phase === 'idle' && enabled ? 'box-none' : 'none'}
        >
          {tools}
        </Animated.View>
      )}
      {typingView}
      {typing !== null && focused ? (
        <SizeRail
          room={typingRoom}
          label={t('post:studio.size')}
          scale={typing.scale}
          onScale={(scale) => {
            onBoxChange(typing.id, { scale });
          }}
          testID="post.size"
        />
      ) : null}
    </GestureHandlerRootView>
  );
}

const PRESS: ViewStyle = { cursor: 'pointer' };
// The slide cuts what leaves it, so its ring stands inside it.
const RING_INSIDE: ViewStyle = { outlineOffset: -rule.focus };

/** What a text slide with no words says, in the color its words would have. */
function EmptySlide({
  tone,
  label,
  onPress,
  testID,
}: {
  tone: 'onMedia' | 'onHighlight';
  label: string;
  onPress: (() => void) | null;
  testID: string;
}): JSX.Element {
  const theme = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View
      style={[
        COVER,
        CENTRED,
        PRESS,
        focused ? { ...focusRingStyle(theme, radius.tile), ...RING_INSIDE } : null,
      ]}
      focusable={true}
      tabIndex={0}
      accessible={true}
      role="button"
      aria-label={label}
      accessibilityActions={[{ name: 'activate' }]}
      onAccessibilityAction={() => onPress?.()}
      onFocus={() => {
        setFocused(true);
      }}
      onBlur={() => {
        setFocused(false);
      }}
      onKeyDown={(event) => {
        const { key } = event.nativeEvent;
        if (key !== 'Enter' && key !== ' ') return;
        event.preventDefault();
        onPress?.();
      }}
      testID={testID}
    >
      <Text role="heading" tone={tone}>
        {label}
      </Text>
    </View>
  );
}

// The corners of the slide's own picture, as far inside it as the line stands.
const KEY_LINE: ViewStyle = { borderRadius: radius.tile - rule.focusGap };
const KEY_LINE_IN: ViewStyle = { borderRadius: radius.tile - rule.focusGap - rule.focus };

/** The photo as one stop: the arrow keys place it, and plus and minus zoom it. */
function PhotoStop({
  zoom,
  label,
  hint,
  focusable,
  onKey,
  testID,
}: {
  zoom: number;
  label: string;
  hint: string;
  focusable: boolean;
  onKey: (key: string) => boolean;
  testID: string;
}): JSX.Element {
  const [focused, setFocused] = useState(false);
  const now = Math.round(zoom * 10) / 10;
  return (
    <View
      style={COVER}
      focusable={focusable}
      tabIndex={focusable ? 0 : -1}
      accessible={focusable}
      accessibilityRole="adjustable"
      aria-label={label}
      accessibilityHint={hint}
      accessibilityValue={{ min: 1, max: CROP_MAX_ZOOM, now }}
      aria-valuemin={1}
      aria-valuemax={CROP_MAX_ZOOM}
      aria-valuenow={now}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(event: AccessibilityActionEvent): void => {
        onKey(event.nativeEvent.actionName === 'increment' ? '+' : '-');
      }}
      onFocus={(event) => {
        // A press on what lies over the photo ends here too, and draws nothing round it.
        setFocused(byKeyboard(event.target));
      }}
      onBlur={() => {
        setFocused(false);
      }}
      onKeyDown={(event) => {
        const { key, altKey, ctrlKey, metaKey } = event.nativeEvent;
        if (altKey || ctrlKey || metaKey) return;
        if (onKey(key)) event.preventDefault();
      }}
      testID={testID}
    >
      {/* The canvas cuts what is outside it, so the focus shows inside its edge. */}
      {focused ? (
        <View
          style={[
            COVER,
            KEY_LINE,
            { borderWidth: rule.focus, borderColor: fixed.studioLineKey, margin: rule.focusGap },
          ]}
          pointerEvents="none"
        >
          <View
            style={[
              COVER,
              KEY_LINE_IN,
              { borderWidth: rule.hairline, borderColor: fixed.studioLine },
            ]}
            pointerEvents="none"
          />
        </View>
      ) : null}
    </View>
  );
}
