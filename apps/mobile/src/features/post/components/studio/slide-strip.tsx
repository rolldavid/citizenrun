import { LIMITS } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import type { SlideRatio } from '@citizenrun/shared/slide';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { ScrollView, View } from 'react-native';
import type { ScrollViewInstance, ViewInstance, ViewStyle } from 'react-native';
import {
  GestureDetector,
  GestureHandlerRootView,
  usePanGesture,
} from 'react-native-gesture-handler';
import type { PanGestureActiveEvent } from 'react-native-gesture-handler';
import Animated, {
  scrollTo,
  useAnimatedRef,
  useFrameCallback,
  useSharedValue,
} from 'react-native-reanimated';
import type { SharedValue } from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import type { StudioSlide } from '@/features/post/view-models/create.types';
import { Icon } from '@/ui/components/icon';
import { Pressable } from '@/ui/components/pressable';
import { elevationStyle } from '@/ui/elevation';
import { playHaptic } from '@/ui/haptic';
import { motion, useReducedMotion, useSettleValue } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space, z } from '@/ui/tokens';
import { useHeldTouch, useTouchAction } from '@/ui/touch-action';

import { byKeyboard } from './by-keyboard';
import { outlineOf } from './choices';
import { SlidePicture } from './slide-picture';
import { cellAt, edgeSpeed, GAP, movedTo, placeNear, widthOf } from './strip-geometry';
import type { Cell } from './strip-geometry';
import { StageTool } from './stage-tool';
import { slideHeight } from './studio-layout';
import { useDrawn } from './use-drawn';

/** The strip is one row: every slide there can be, and the two ways to add one. */
const PER_ROW = LIMITS.photosPerPost + 2;
/** How far the pointer goes, and how long a finger rests, before a thumbnail is picked up. */
const DRAG_FROM = 6;
const HOLD_MS = 250;
/** A distance no finger goes: a drag that waits for the rest is not begun by a movement. */
const NEVER_FROM = 100_000;
/** A row that scrolls keeps room for the outline of the slide in view, for what stands on its corner, and for one that is lifted. */
const ROW_ROOM = space.x3;

/** A frame that took longer, in milliseconds, scrolls no further than this one. */
const LONGEST_FRAME = 50;

// A drag moves what is under it and selects nothing on the page: a web style that React Native's
// types leave out.
const NO_SELECTION = { userSelect: 'none' } as ViewStyle;
const THUMB: ViewStyle = { borderRadius: radius.small, overflow: 'hidden' };
const PLACED: ViewStyle = { position: 'absolute', left: 0, top: 0 };
const ADD: ViewStyle = {
  borderRadius: radius.small,
  alignItems: 'center',
  justifyContent: 'center',
};
const EDGE_LINE: ViewStyle = { borderWidth: rule.hairline };
/**
 * The button that takes a slide away: small on the corner, in a target of its own that reaches as
 * far up as the row does and lies over the slide beside it.
 */
const REMOVE_SIDE = size.icon.standard;
const REMOVE: ViewStyle = {
  position: 'absolute',
  top: ROW_ROOM - space.x2,
  right: space.x2,
  width: REMOVE_SIDE,
  height: REMOVE_SIDE,
  borderRadius: radius.full,
  alignItems: 'center',
  justifyContent: 'center',
  borderWidth: rule.hairline,
};
const REMOVE_PLACE: ViewStyle = {
  position: 'absolute',
  top: -ROW_ROOM,
  right: -space.x4,
};
const REMOVE_TARGET: ViewStyle = { width: size.target, height: size.target };
const CENTERED: ViewStyle = { flexGrow: 1, justifyContent: 'center' };
// Out of sight and still met by the Tab key and a screen reader, as a skip link is.
const UNSEEN: ViewStyle = {
  position: 'absolute',
  width: rule.hairline,
  height: rule.hairline,
  overflow: 'hidden',
};
const STEP: ViewStyle = {
  position: 'absolute',
  top: 0,
  bottom: 0,
  justifyContent: 'center',
  zIndex: z.sticky,
};

/** One slide in the strip. The others give it room as it is carried past them. */
function Thumb({
  slide,
  ratio,
  cell,
  at,
  lifted,
  carriedX,
  carriedY,
  selected,
  label,
  target,
  onSelect,
  onKey,
  remove,
  testID,
}: {
  slide: StudioSlide;
  ratio: SlideRatio;
  cell: Cell;
  at: { x: number; y: number };
  lifted: boolean;
  carriedX: SharedValue<number>;
  carriedY: SharedValue<number>;
  selected: boolean;
  label: string;
  target: (host: ViewInstance | null) => void;
  onSelect: () => void;
  onKey: (key: string, moves: boolean) => boolean;
  /** Takes the slide away; null while it is not the one in view, or is in the hand. */
  remove: { label: string; onPress: () => void; testID: string } | null;
  testID: string;
}): JSX.Element {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const { value: x, settle: settleX } = useSettleValue(at.x);
  const { value: y, settle: settleY } = useSettleValue(at.y);
  const { value: grown, settle: grow } = useSettleValue(1);
  useEffect(() => {
    scheduleOnUI(settleX, at.x, 'snap');
    scheduleOnUI(settleY, at.y, 'snap');
  }, [at.x, at.y, settleX, settleY]);
  useEffect(() => {
    if (!reduced) scheduleOnUI(grow, lifted ? motion.scale.run : 1, 'snap');
  }, [grow, lifted, reduced]);
  const moved = useDrawn(() => {
    'worklet';
    return {
      transform: [
        { translateX: lifted ? carriedX.get() : x.get() },
        { translateY: lifted ? carriedY.get() : y.get() },
        { scale: grown.get() },
      ],
    };
  }, [lifted, carriedX, carriedY, x, y, grown]);
  return (
    <Animated.View
      role="listitem"
      style={[PLACED, cell, { zIndex: lifted || remove !== null ? z.sticky : 0 }, moved]}
    >
      <View
        onKeyDown={(event) => {
          const { key, altKey, metaKey } = event.nativeEvent;
          if (!onKey(key, altKey || metaKey)) return;
          event.preventDefault();
        }}
      >
        <Pressable
          ref={target}
          role="button"
          label={label}
          state={{ selected }}
          focusable={selected}
          feedback="none"
          radius={radius.small}
          drawn={cell}
          onPress={onSelect}
          picture={
            <View
              style={[
                { borderRadius: radius.small },
                selected ? outlineOf(theme.color.text) : null,
                lifted ? elevationStyle(theme.name, 'overlay') : null,
              ]}
            >
              <View style={[THUMB, cell]}>
                <SlidePicture slide={slide} ratio={ratio} width={cell.width} />
              </View>
            </View>
          }
          testID={testID}
        />
      </View>
      {remove === null ? null : (
        <View style={REMOVE_PLACE}>
          <Pressable
            role="button"
            label={remove.label}
            radius={radius.full}
            ringInside={true}
            pressScale="icon"
            onPress={remove.onPress}
            picture={
              <View style={REMOVE_TARGET}>
                <View
                  style={[
                    REMOVE,
                    { backgroundColor: theme.color.surface, borderColor: theme.color.rule },
                  ]}
                >
                  <Icon name="close" size="small" />
                </View>
              </View>
            }
            testID={remove.testID}
          />
        </View>
      )}
    </Animated.View>
  );
}

export type SlideStripProps = {
  slides: readonly StudioSlide[];
  selectedId: string | null;
  ratio: SlideRatio;
  /** How far the row is inset from the edges of its place, which it scrolls to. */
  inset: number;
  onSelect: (id: string) => void;
  onMove: (id: string, toIndex: number) => void;
  onRemove: (id: string) => void;
  canAdd: boolean;
  onAddPhotos: () => void;
  onAddText: () => void;
  announce: (text: string) => void;
  /** A thumbnail that is carried, for a still: which one, and how far from its own place. */
  carriedStill?: { index: number; to: number; x: number; y: number };
  t: TFunction;
  testID: string;
};

/**
 * C-SlideStrip: the slides of the post in order, each as it will be posted, then the two ways to add
 * one: photos, and words on a color. A thumbnail is dragged to its place; Alt with an arrow key and
 * two arrow buttons do the same, which show themselves to a person who uses the keyboard. The slide
 * in view is taken away by the button on its corner.
 */
export function SlideStrip({
  slides,
  selectedId,
  ratio,
  inset,
  onSelect,
  onMove,
  onRemove,
  canAdd,
  onAddPhotos,
  onAddText,
  announce,
  carriedStill,
  t,
  testID,
}: SlideStripProps): JSX.Element {
  const theme = useTheme();
  // True while the focus a keyboard brought is in the strip.
  const [keyed, setKeyed] = useState(false);
  // True from the lift of a thumbnail until the press its release brings is over.
  const inHand = useRef(false);
  const thumbs = useRef(new Map<string, ViewInstance>());
  const scroller = useAnimatedRef<ScrollViewInstance>();
  const total = slides.length;
  const width = size.stripThumb.pane;
  const cell = { width, height: slideHeight(width, ratio) };
  const at = slides.findIndex((slide) => slide.id === selectedId);

  const lifting = cellAt(carriedStill?.index ?? 0, PER_ROW, cell);
  const carriedX = useSharedValue(lifting.x + (carriedStill?.x ?? 0));
  const carriedY = useSharedValue(lifting.y);
  const stillId = carriedStill === undefined ? undefined : slides[carriedStill.index]?.id;
  const [carried, setCarried] = useState<{ id: string; to: number } | null>(
    stillId === undefined || carriedStill === undefined
      ? null
      : { id: stillId, to: carriedStill.to },
  );
  const from = carried === null ? -1 : slides.findIndex((slide) => slide.id === carried.id);
  const order = carried === null || from < 0 ? slides : movedTo(slides, from, carried.to);

  const say = useCallback(
    (to: number): void => {
      announce(t('post:studio.slideMoved', { n: to + 1, total }));
    },
    [announce, t, total],
  );
  const move = (id: string, to: number): void => {
    if (to < 0 || to >= total) return;
    onMove(id, to);
    say(to);
  };

  const carry = (x: number, y: number): void => {
    setCarried((before) => {
      if (before === null) return before;
      const to = placeNear({ x, y }, total, PER_ROW, cell);
      return to === before.to ? before : { ...before, to };
    });
  };

  // While a slide is carried to an end of a row that scrolls, the row goes on under it.
  const offset = useSharedValue(0);
  const shown = useSharedValue(0);
  const finger = useSharedValue(0);
  const longest = 2 * inset + widthOf(total + (canAdd ? 2 : 0), PER_ROW, cell);
  const edge = useFrameCallback(({ timeSincePreviousFrame }) => {
    'worklet';
    const speed = edgeSpeed(inset + finger.get() - offset.get(), shown.get());
    const most = Math.max(longest - shown.get(), 0);
    const step = (speed * Math.min(timeSincePreviousFrame ?? 0, LONGEST_FRAME)) / 1000;
    const next = Math.min(Math.max(offset.get() + step, 0), most);
    const gone = next - offset.get();
    if (gone === 0) return;
    offset.set(next);
    scrollTo(scroller, next, 0, false);
    carriedX.set(carriedX.get() + gone);
    finger.set(finger.get() + gone);
    scheduleOnRN(carry, finger.get(), 0);
  }, false);

  const [stripView, hold] = useHeldTouch();
  const lift = (x: number, y: number): void => {
    const place = placeNear({ x, y }, total, PER_ROW, cell);
    const slide = slides[place];
    if (slide === undefined) return;
    const start = cellAt(place, PER_ROW, cell);
    carriedX.set(start.x);
    carriedY.set(start.y);
    hold(true);
    inHand.current = true;
    setCarried({ id: slide.id, to: place });
    onSelect(slide.id);
    edge.setActive(true);
  };
  const drop = (): void => {
    hold(false);
    edge.setActive(false);
    // The browser presses what the pointer is let go on: that press is still the drag's.
    setTimeout(() => {
      inHand.current = false;
    }, 0);
    setCarried(null);
    if (carried === null || from < 0 || carried.to === from) return;
    playHaptic('light');
    move(carried.id, carried.to);
  };

  // A pointer drags at once; a finger rests first, so that the row still scrolls under it.
  const [pointer, setPointer] = useState(false);
  const onActivate = (event: PanGestureActiveEvent): void => {
    'worklet';
    finger.set(event.x);
    scheduleOnRN(lift, event.x - event.translationX, event.y - event.translationY);
  };
  const onUpdate = (event: PanGestureActiveEvent): void => {
    'worklet';
    carriedX.set(carriedX.get() + event.changeX);
    finger.set(event.x);
    scheduleOnRN(carry, event.x, event.y);
  };
  const onFinalize = (): void => {
    'worklet';
    scheduleOnRN(drop);
  };
  const gesture = usePanGesture(
    useTouchAction('pan-x', {
      enabled: total > 1,
      minDistance: pointer ? DRAG_FROM : NEVER_FROM,
      activateAfterLongPress: pointer ? 0 : HOLD_MS,
      onActivate,
      onUpdate,
      onFinalize,
    }),
  );

  // The slide in view is in the row's view too; a phone's row scrolls only once it is measured.
  const [content, setContent] = useState(0);
  const carriedId = carried?.id;
  const viewed = cellAt(Math.max(at, 0), PER_ROW, cell).x;
  useEffect(() => {
    // A slide in the hand stays under it: the row comes to it once it is let go.
    if (carriedId !== undefined) return;
    scroller.current?.scrollTo({
      x: Math.max(viewed - 2 * (width + GAP), 0),
      y: 0,
      animated: true,
    });
  }, [viewed, width, carriedId, scroller, content]);

  const box = { width: widthOf(total + (canAdd ? 2 : 0), PER_ROW, cell), height: cell.height };
  const adds = [
    { id: 'add', icon: 'plus', label: t('post:studio.addPhotos'), onPress: onAddPhotos },
    { id: 'add-text', icon: 'text', label: t('post:studio.addTextSlide'), onPress: onAddText },
  ] as const;
  const steps = [
    {
      by: -1,
      icon: 'arrowLeft',
      label: t('post:studio.moveEarlier', { n: at + 1 }),
      id: 'earlier',
    },
    { by: 1, icon: 'arrow', label: t('post:studio.moveLater', { n: at + 1 }), id: 'later' },
  ] as const;

  const strip = (
    <GestureHandlerRootView style={box}>
      <GestureDetector gesture={gesture} touchAction="pan-x">
        <View
          ref={stripView}
          collapsable={false}
          style={[box, NO_SELECTION]}
          role="list"
          aria-label={t('post:studio.slides')}
          testID={testID}
          onPointerEnter={(event) => {
            setPointer(event.nativeEvent.pointerType !== 'touch');
          }}
        >
          {slides.map((slide, index) => (
            <Thumb
              key={slide.id}
              slide={slide}
              ratio={ratio}
              cell={cell}
              at={cellAt(order.indexOf(slide), PER_ROW, cell)}
              lifted={slide.id === carried?.id}
              carriedX={carriedX}
              carriedY={carriedY}
              selected={slide.id === selectedId}
              label={
                slide.kind === 'photo'
                  ? t('post:studio.slideLabelPhoto', { n: index + 1, total })
                  : t('post:studio.slideLabelText', { n: index + 1, total })
              }
              target={(host) => {
                if (host === null) thumbs.current.delete(slide.id);
                else thumbs.current.set(slide.id, host);
              }}
              onSelect={() => {
                onSelect(slide.id);
              }}
              onKey={(key, moves) => {
                const step = key === 'ArrowRight' ? 1 : key === 'ArrowLeft' ? -1 : 0;
                const next = slides[index + step];
                if (step === 0) return false;
                if (moves) move(slide.id, index + step);
                else if (next !== undefined) thumbs.current.get(next.id)?.focus();
                return true;
              }}
              remove={
                slide.id === selectedId && carried === null
                  ? {
                      label: t('post:studio.removeSlide', { n: index + 1 }),
                      onPress: () => {
                        if (!inHand.current) onRemove(slide.id);
                      },
                      testID: `${testID}-remove`,
                    }
                  : null
              }
              testID={`${testID}-${slide.id}`}
            />
          ))}
          {canAdd
            ? adds.map(({ id, icon, label, onPress }, index) => {
                const { x, y } = cellAt(total + index, PER_ROW, cell);
                return (
                  <View key={id} role="listitem" style={[PLACED, { left: x, top: y }]}>
                    <Pressable
                      role="button"
                      label={label}
                      radius={radius.small}
                      hover="fill"
                      drawn={cell}
                      onPress={onPress}
                      testID={`${testID}-${id}`}
                    >
                      <View style={[ADD, EDGE_LINE, cell, { borderColor: theme.color.rule }]}>
                        <Icon name={icon} size="standard" />
                      </View>
                    </Pressable>
                  </View>
                );
              })
            : null}
        </View>
      </GestureDetector>
    </GestureHandlerRootView>
  );

  return (
    <View
      onFocus={(event) => {
        setKeyed(byKeyboard(event.target));
      }}
      onBlur={() => {
        setKeyed(false);
      }}
    >
      <ScrollView
        ref={scroller}
        horizontal={true}
        showsHorizontalScrollIndicator={false}
        scrollEnabled={carried === null}
        scrollEventThrottle={16}
        onScroll={({ nativeEvent }) => {
          if (carried === null) offset.set(nativeEvent.contentOffset.x);
        }}
        onLayout={({ nativeEvent }) => {
          shown.set(nativeEvent.layout.width);
        }}
        onContentSizeChange={setContent}
        style={{ marginVertical: -ROW_ROOM }}
        contentContainerStyle={[CENTERED, { paddingHorizontal: inset, paddingVertical: ROW_ROOM }]}
      >
        {strip}
      </ScrollView>
      {total < 2
        ? null
        : steps.map(({ by, icon, label, id }) => (
            <View
              key={id}
              style={keyed ? [STEP, by < 0 ? { left: space.x2 } : { right: space.x2 }] : UNSEEN}
            >
              <StageTool
                label={label}
                glyph={icon}
                on="ground"
                disabled={at + by < 0 || at + by >= total}
                onPress={() => {
                  if (selectedId !== null) move(selectedId, at + by);
                }}
                testID={`${testID}-${id}`}
              />
            </View>
          ))}
    </View>
  );
}
