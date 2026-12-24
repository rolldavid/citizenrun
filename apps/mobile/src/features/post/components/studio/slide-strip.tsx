import { LIMITS } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import type { SlideRatio } from '@citizenrun/shared/slide';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { ScrollView, View } from 'react-native';
import type { HostInstance, ScrollViewInstance, ViewInstance, ViewStyle } from 'react-native';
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
import { IconButton } from '@/ui/components/icon-button';
import { Menu } from '@/ui/components/menu';
import { Pressable } from '@/ui/components/pressable';
import { SegmentedControl } from '@/ui/components/segmented-control';
import { elevationStyle } from '@/ui/elevation';
import { playHaptic } from '@/ui/haptic';
import { motion, useReducedMotion, useSettleValue } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { radius, size, space, z } from '@/ui/tokens';
import { useHeldTouch, useTouchAction } from '@/ui/touch-action';

import { outlineOf } from './choices';
import { SlidePicture } from './slide-picture';
import { cellAt, edgeSpeed, GAP, movedTo, placeNear, widthOf } from './strip-geometry';
import type { Cell } from './strip-geometry';
import { slideHeight } from './studio-layout';
import { useDrawn } from './use-drawn';

/** Thumbnails to a row in the pane. */
const PER_ROW = 5;
/** How far the pointer goes, and how long a finger rests, before a thumbnail is picked up. */
const DRAG_FROM = 6;
const HOLD_MS = 250;
/** A distance no finger goes: a drag that waits for the rest is not begun by a movement. */
const NEVER_FROM = 100_000;
/** A row that scrolls keeps room for the outline of the slide in view, and for one that is lifted. */
const ROW_ROOM = space.x2;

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
const ACTIONS: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'space-between',
};
const ICONS_ROW: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x1 };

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
    <Animated.View role="listitem" style={[PLACED, cell, { zIndex: lifted ? z.sticky : 0 }, moved]}>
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
                selected ? outlineOf(theme.color.brand) : null,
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
    </Animated.View>
  );
}

export type SlideStripProps = {
  slides: readonly StudioSlide[];
  selectedId: string | null;
  ratio: SlideRatio;
  /** 'wrap': five to a row, in the pane. 'row': one row that scrolls, in the dock. */
  layout: 'wrap' | 'row';
  /** How far the dock's rows are inset from its edges, which the row scrolls to. */
  inset?: number;
  onSelect: (id: string) => void;
  onMove: (id: string, toIndex: number) => void;
  onRemove: (id: string) => void;
  onRatioChange: (ratio: SlideRatio) => void;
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
 * C-SlideStrip: the slides of the post in order, each as it will be posted, and what is done to a
 * slide as a whole. A thumbnail is dragged to its place; the two arrows, and Alt with an arrow key,
 * do the same.
 */
export function SlideStrip({
  slides,
  selectedId,
  ratio,
  layout,
  inset = 0,
  onSelect,
  onMove,
  onRemove,
  onRatioChange,
  canAdd,
  onAddPhotos,
  onAddText,
  announce,
  carriedStill,
  t,
  testID,
}: SlideStripProps): JSX.Element {
  const theme = useTheme();
  const [adding, setAdding] = useState(false);
  const addButton = useRef<HostInstance | null>(null);
  const thumbs = useRef(new Map<string, ViewInstance>());
  const scroller = useAnimatedRef<ScrollViewInstance>();
  const total = slides.length;
  const wide = layout === 'wrap';
  const perRow = wide ? PER_ROW : LIMITS.photosPerPost + 1;
  const width = wide ? size.stripThumb.pane : size.stripThumb.dock;
  const cell = { width, height: slideHeight(width, ratio) };
  const at = slides.findIndex((slide) => slide.id === selectedId);

  const lifting = cellAt(carriedStill?.index ?? 0, perRow, cell);
  const carriedX = useSharedValue(lifting.x + (carriedStill?.x ?? 0));
  const carriedY = useSharedValue(lifting.y + (wide ? (carriedStill?.y ?? 0) : 0));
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
      const to = placeNear({ x, y }, total, perRow, cell);
      return to === before.to ? before : { ...before, to };
    });
  };

  // While a slide is carried to an end of a row that scrolls, the row goes on under it.
  const offset = useSharedValue(0);
  const shown = useSharedValue(0);
  const finger = useSharedValue(0);
  const longest = 2 * inset + widthOf(total + (canAdd ? 1 : 0), perRow, cell);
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
    const place = placeNear({ x, y }, total, perRow, cell);
    const slide = slides[place];
    if (slide === undefined) return;
    const start = cellAt(place, perRow, cell);
    carriedX.set(start.x);
    carriedY.set(start.y);
    hold(true);
    setCarried({ id: slide.id, to: place });
    onSelect(slide.id);
    if (!wide) edge.setActive(true);
  };
  const drop = (): void => {
    hold(false);
    edge.setActive(false);
    setCarried(null);
    if (carried === null || from < 0 || carried.to === from) return;
    playHaptic('light');
    move(carried.id, carried.to);
  };

  // A pointer drags at once; a finger rests first, so that the row still scrolls under it.
  const [pointer, setPointer] = useState(false);
  const atOnce = pointer || wide;
  const onActivate = (event: PanGestureActiveEvent): void => {
    'worklet';
    finger.set(event.x);
    scheduleOnRN(lift, event.x - event.translationX, event.y - event.translationY);
  };
  const onUpdate = (event: PanGestureActiveEvent): void => {
    'worklet';
    carriedX.set(carriedX.get() + event.changeX);
    // A row of the dock scrolls, and cuts off what leaves its line.
    if (wide) carriedY.set(carriedY.get() + event.changeY);
    finger.set(event.x);
    scheduleOnRN(carry, event.x, event.y);
  };
  const onFinalize = (): void => {
    'worklet';
    scheduleOnRN(drop);
  };
  const gesture = usePanGesture(
    useTouchAction(wide ? 'none' : 'pan-x', {
      enabled: total > 1,
      minDistance: atOnce ? DRAG_FROM : NEVER_FROM,
      activateAfterLongPress: atOnce ? 0 : HOLD_MS,
      onActivate,
      onUpdate,
      onFinalize,
    }),
  );

  // The slide in view is in the row's view too; a phone's row scrolls only once it is measured.
  const [content, setContent] = useState(0);
  const carriedId = carried?.id;
  const viewed = cellAt(Math.max(at, 0), perRow, cell).x;
  useEffect(() => {
    // A slide in the hand stays under it: the row comes to it once it is let go.
    if (wide || carriedId !== undefined) return;
    scroller.current?.scrollTo({
      x: Math.max(viewed - 2 * (width + GAP), 0),
      y: 0,
      animated: true,
    });
  }, [viewed, wide, width, carriedId, scroller, content]);

  const cells = total + (canAdd ? 1 : 0);
  const rows = Math.ceil(cells / perRow);
  const box = {
    width: widthOf(cells, perRow, cell),
    height: rows * cell.height + (rows - 1) * GAP,
  };
  const addAt = cellAt(total, perRow, cell);

  const strip = (
    <GestureHandlerRootView style={box}>
      <GestureDetector gesture={gesture} touchAction={wide ? 'none' : 'pan-x'}>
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
              at={cellAt(order.indexOf(slide), perRow, cell)}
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
              testID={`${testID}-${slide.id}`}
            />
          ))}
          {canAdd ? (
            <View
              ref={addButton}
              collapsable={false}
              role="listitem"
              style={[PLACED, { left: addAt.x, top: addAt.y }]}
            >
              <Pressable
                role="button"
                label={t('post:studio.addSlide')}
                state={{ expanded: adding }}
                radius={radius.small}
                hover="fill"
                drawn={cell}
                onPress={() => {
                  setAdding(true);
                }}
                testID={`${testID}-add`}
              >
                <View style={[ADD, cell, { backgroundColor: theme.color.well }]}>
                  <Icon name="plus" size="standard" />
                </View>
              </Pressable>
            </View>
          ) : null}
        </View>
      </GestureDetector>
    </GestureHandlerRootView>
  );

  return (
    <View style={{ gap: wide ? space.x3 : space.x2 }}>
      {wide ? (
        strip
      ) : (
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
          style={{ marginHorizontal: -inset, marginVertical: -ROW_ROOM }}
          contentContainerStyle={{ paddingHorizontal: inset, paddingVertical: ROW_ROOM }}
        >
          {strip}
        </ScrollView>
      )}
      <View style={ACTIONS}>
        <SegmentedControl
          label={t('common:ui.crop.ratio')}
          value={ratio}
          options={[
            { value: 'portrait', label: t('common:ui.crop.portrait') },
            { value: 'square', label: t('common:ui.crop.square') },
          ]}
          onChange={(value) => {
            onRatioChange(value === 'square' ? 'square' : 'portrait');
          }}
          testID={`${testID}-ratio`}
        />
        <View style={ICONS_ROW}>
          <IconButton
            icon="arrowLeft"
            size="sm"
            label={t('post:studio.moveEarlier', { n: at + 1 })}
            disabled={at <= 0}
            onPress={() => {
              if (selectedId !== null) move(selectedId, at - 1);
            }}
            testID={`${testID}-earlier`}
          />
          <IconButton
            icon="arrow"
            size="sm"
            label={t('post:studio.moveLater', { n: at + 1 })}
            disabled={at < 0 || at >= total - 1}
            onPress={() => {
              if (selectedId !== null) move(selectedId, at + 1);
            }}
            testID={`${testID}-later`}
          />
          <IconButton
            icon="trash"
            size="sm"
            tone="danger"
            label={t('post:studio.removeSlide', { n: at + 1 })}
            disabled={at < 0}
            onPress={() => {
              if (selectedId !== null) onRemove(selectedId);
            }}
            testID={`${testID}-remove`}
          />
        </View>
      </View>
      <Menu
        open={adding}
        onClose={() => {
          setAdding(false);
        }}
        anchor={addButton}
        label={t('post:studio.addSlide')}
        items={[
          {
            id: 'photos',
            label: t('post:studio.addPhotos'),
            icon: 'image',
            onSelect: onAddPhotos,
          },
          {
            id: 'text',
            label: t('post:studio.addTextSlide'),
            icon: 'text',
            onSelect: onAddText,
          },
        ]}
        testID={`${testID}-add-menu`}
      />
    </View>
  );
}
