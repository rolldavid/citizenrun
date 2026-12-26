import { layoutSlide, SLIDE } from '@citizenrun/cards/slide';
import type { SlideBoxLayout } from '@citizenrun/cards/slide';
import type { TFunction } from '@citizenrun/shared';
import { slideColorsFor } from '@citizenrun/shared/slide';
import type { SlideBackgroundId, SlideBox, SlideRatio } from '@citizenrun/shared/slide';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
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
  zoomView,
} from '@/ui/components/cropper-geometry';
import type { CropView } from '@/ui/components/cropper-geometry';
import { Text } from '@/ui/components/text';
import { elevationStyle } from '@/ui/elevation';
import { focusRingStyle } from '@/ui/focus';
import { motion, useFade } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { fixed, radius, rule, size, space } from '@/ui/tokens';

import { handlePlaces, turnsUnder } from './box-geometry';
import type { BoxPlace } from './box-geometry';
import { useLiveBox, useLivePhoto } from './live-box';
import { pageElement } from './page-element';
import { PhotoLayer, photoView, Thirds } from './photo-layer';
import { Bin, DegreeChip, Guide, SelectionFrame } from './selection-frame';
import { SlideBoxStop, SlideBoxView } from './slide-box';
import { SlidePicture } from './slide-picture';
import { layoutTyped, TypingField } from './typing-field';
import type { StepBox, StepName } from './use-box-steps';
import { useStageGestures } from './use-stage-gestures';
import type { BoxDraft, StageBox, StageShown } from './use-stage-gestures';

type Crop = NonNullable<CreateMediaItem['crop']>;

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
  onStartTyping: (id: string) => void;
  onEndTyping: () => void;
  onRemoveBox: (id: string) => void;
  onAddBox: (() => void) | null;
  onCropChange: (crop: Crop) => void;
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

/** How far one notch of a wheel enlarges: a share of what is there for each point it reports. */
const WHEEL = 0.0025;

/** The steps a screen reader can ask of a box on a phone, in the panel's order. */
const ACTION_STEPS: readonly StepName[] = [
  'moveLeft',
  'moveRight',
  'moveUp',
  'moveDown',
  'larger',
  'smaller',
  'turnLeft',
  'turnRight',
  'centre',
  'straighten',
];

function actionsOf(t: TFunction): readonly { name: string; label: string }[] {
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
    { name: 'edit', label: t('post:studio.editText') },
    { name: 'remove', label: t('post:studio.removeText') },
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
function useComings(slide: StudioSlide): {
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
      const left = seen.boxes.filter((box) => !has.has(box.id) && box.text.trim() !== '');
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
  onStartTyping,
  onEndTyping,
  onRemoveBox,
  onAddBox,
  onCropChange,
  shownStill,
  t,
  testID,
}: SlideCanvasProps): JSX.Element {
  const theme = useTheme();
  const unit = canvas.width / SLIDE.width;
  const left = Math.round((stage.width - canvas.width) / 2);
  const top = Math.round((stage.height - canvas.height) / 2);
  const origin = useMemo(() => ({ x: left, y: top }), [left, top]);
  const live = useLiveBox();
  const livePhoto = useLivePhoto();
  const typing = slide.boxes.find((box) => box.id === typingBoxId) ?? null;
  const [draft, setDraft] = useState<BoxDraft | null>(null);

  // Another slide came into view: the one before it fades over it.
  const [drawn, setDrawn] = useState(slide);
  const [leaving, setLeaving] = useState<StudioSlide | null>(null);
  if (drawn !== slide) {
    setDrawn(slide);
    if (drawn.id !== slide.id) setLeaving(drawn);
  }
  const { back, gone } = useComings(slide);

  const background = slide.kind === 'text' ? slide.background : null;
  const laid = useMemo(
    () =>
      layoutSlide({
        ratio,
        background,
        boxes: slide.boxes.map((box) =>
          draft?.id === box.id ? { ...box, scale: draft.scale, wrap: draft.wrap } : box,
        ),
      }).boxes,
    [background, draft, ratio, slide.boxes],
  );
  const placeOf = (box: { id: string }, layout: SlideBoxLayout, scale: number): BoxPlace => ({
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
  const handles =
    selected === null || typing !== null
      ? []
      : handlePlaces(selected.place, {
          sides: selected.layout.lines.length > 1,
          under: turnsUnder(selected.place, stage),
        });
  const stageBoxes: StageBox[] = views.map(({ box, layout, place }) => ({
    place,
    scale: box.scale,
    wrap: box.wrap,
    units: { width: layout.width, height: layout.height },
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
  const [typed, setTyped] = useState(typingBoxId);
  if (typed !== typingBoxId) {
    setTyped(typingBoxId);
    if (typed !== null && typed === selectedBoxId) giveFocus(typed);
  }

  const gestures = useStageGestures({
    enabled: enabled && typing === null,
    pressable: enabled,
    boxes: stageBoxes,
    selectedId: selectedBoxId,
    handles,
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
    onPress: ({ boxId, wasSelected }) => {
      if (typing !== null) {
        onEndTyping();
        return;
      }
      if (boxId !== null) {
        if (wasSelected) onStartTyping(boxId);
        else onSelectBox(boxId);
        return;
      }
      if (selectedBoxId !== null) onSelectBox(null);
      else if (slide.kind === 'text' && slide.boxes.length === 0) onAddBox?.();
    },
    onSelectBox,
    onBoxChange,
    onRemoveBox,
    onPlace: place,
    onRelease: giveFocus,
    onDraft: setDraft,
  });
  const shown = shownStill ?? gestures.shown;

  // The wheel, and a trackpad's pinch, which a browser reports as one. A phone's view hears neither.
  const wheel = useRef<(deltaY: number) => boolean>(() => false);
  useEffect(() => {
    wheel.current = (deltaY) => {
      if (!enabled || typing !== null) return false;
      const factor = Math.exp(-deltaY * WHEEL);
      if (selected !== null) {
        onBoxChange(selected.box.id, { scale: selected.box.scale * factor });
        return true;
      }
      if (slide.kind !== 'photo' || view === null) return false;
      place(zoomView(view, view.zoom * factor, slide, canvas));
      return true;
    };
  });
  const surface = useRef<ViewInstance>(null);
  useEffect(() => {
    const element = pageElement(surface.current);
    if (element === null) return undefined;
    const onWheel = (event: WheelEvent): void => {
      if (wheel.current(event.deltaY)) event.preventDefault();
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      element.removeEventListener('wheel', onWheel);
    };
  }, []);

  const onKey = (box: StudioBox, key: string, shift: boolean): boolean => {
    if (!enabled) return false;
    const step = stepForKey(key, shift);
    if (step !== null) {
      onStep(box.id, step, shift && step.startsWith('move'));
      return true;
    }
    switch (key) {
      case 'Enter':
        onStartTyping(box.id);
        return true;
      case 'Delete':
      case 'Backspace':
        onRemoveBox(box.id);
        return true;
      case 'Escape':
        if (!hearsEscape) return false;
        onSelectBox(null);
        return true;
      default:
        return false;
    }
  };
  const actions = actionsOf(t);
  const focused = typing !== null && typingRoom !== null;
  const others = useFade(!focused);
  const words = (box: StudioBox): string => {
    const text = box.text.trim();
    return text === '' ? t('post:studio.boxEmpty') : text;
  };

  const typingView = ((): JSX.Element | null => {
    if (typing === null) return null;
    const placeholder = t('post:studio.placeholder');
    const layout = layoutTyped(typing, placeholder, ratio);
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
        placeholder={placeholder}
        label={words(typing)}
        onChange={(text) => {
          onBoxChange(typing.id, { text });
        }}
        onEscape={hearsEscape ? onEndTyping : null}
        waits={waits}
        testID={`${testID}-typing`}
      />
    );
  })();

  const lift = stage.width > canvas.width ? elevationStyle(theme.name, 'card') : null;
  const binAt = { x: left + canvas.width / 2, y: top + canvas.height - BIN_FROM_EDGE };
  return (
    <GestureHandlerRootView style={[ROOT, stage]}>
      <GestureDetector gesture={gestures.gesture} touchAction="none">
        <View
          ref={surface}
          collapsable={false}
          style={[stage, NO_SELECTION]}
          role="group"
          aria-label={label}
          testID={testID}
        >
          <View style={[CANVAS, { left, top, ...canvas, backgroundColor: theme.color.well }, lift]}>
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
                    appears={back.has(box.id) ? 'in' : null}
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
                  selected={box.id === selectedBoxId}
                  focusTurn={focus?.id === box.id ? focus.turn : 0}
                  label={words(box)}
                  roleLabel={t('post:studio.boxRole')}
                  hint={t('post:studio.boxHint')}
                  actions={actions}
                  onFocus={() => {
                    if (box.id !== selectedBoxId) onSelectBox(box.id);
                  }}
                  onKey={(key, shift) => onKey(box, key, shift)}
                  onAction={(name) => {
                    const step = ACTION_STEPS.find((one) => one === name);
                    if (step !== undefined) onStep(box.id, step);
                    else if (name === 'edit' || name === 'activate') onStartTyping(box.id);
                    else if (name === 'remove') onRemoveBox(box.id);
                  }}
                  testID={`${testID}-box-${String(index)}`}
                />
              ))}
          {shown.bin ? <Bin over={shown.overBin} {...binAt} testID={`${testID}-bin`} /> : null}
          {selected === null || typing !== null ? null : (
            <SelectionFrame
              place={selected.place}
              scale={selected.layout.scale}
              live={live}
              handles={shown.phase === 'moving' ? [] : handles}
              testID={`${testID}-frame`}
            />
          )}
          {selected === null || shown.degrees === null ? null : (
            <DegreeChip
              place={selected.place}
              text={t('post:studio.degrees', { degrees: shown.degrees })}
              snapped={shown.turnSnapped}
            />
          )}
        </View>
      </GestureDetector>
      {typingView}
    </GestureHandlerRootView>
  );
}

const PRESS: ViewStyle = { cursor: 'pointer' };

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
      style={[COVER, CENTRED, PRESS, focused ? focusRingStyle(theme, radius.none) : null]}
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
      onFocus={() => {
        setFocused(true);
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
            { borderWidth: rule.focus, borderColor: fixed.studioLineKey, margin: rule.focusGap },
          ]}
          pointerEvents="none"
        >
          <View
            style={[COVER, { borderWidth: rule.hairline, borderColor: fixed.studioLine }]}
            pointerEvents="none"
          />
        </View>
      ) : null}
    </View>
  );
}
