import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, View } from 'react-native';
import type { ScrollViewInstance, ViewStyle } from 'react-native';
import {
  GestureDetector,
  GestureHandlerRootView,
  usePanGesture,
} from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { isWorkletFunction, scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { elevationStyle } from '@/ui/elevation';
import { motion, useFade, useReducedMotion, useSettleValue } from '@/ui/motion';
import type { AnimatedStyle } from '@/ui/motion';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { Content, FILL, Header, MapPlacePanel, dismissal } from './map-place-panel';
import type { MapPlaceProps } from './map-place-panel';
import { Pressable } from './pressable';
import { scrollAreaRing, useScrollAreaFocus } from './scroll-area-focus';

export type MapSheetProps = MapPlaceProps & {
  /** The points of the screen the sheet covers, each time it settles; 0 when it closes. Never called by the panel. */
  onCoveredHeightChange?: (height: number) => void;
  /** The detent the sheet first rises to. Default 'half'. */
  initialDetent?: 'peek' | 'half' | 'full';
  /** The most of its box the sheet covers at its half detent. Default: half of the box. */
  halfHeight?: number;
  /**
   * The place is no longer chosen, and the sheet slides away with what it held; `onLeft` says when it has
   * gone. Another place given meanwhile raises it again. The panel has no such slide.
   */
  leaving?: boolean;
  onLeft?: () => void;
};

type Detent = NonNullable<MapSheetProps['initialDetent']>;
type Tops = Readonly<Record<Detent, number>>;

// A worklet takes what it reads with it: these are numbers, not the token table.
/** How far the finger travels before the drag takes an axis. */
const SLOP = space.x2;
/** The sideways travel that makes a swipe. */
const SWIPE = size.target;
/** How far ahead of its release a drag is read. */
const AHEAD_MS = motion.duration.sheet;

/** Detents in the order a top that fits two of them is read. */
const DETENTS = ['full', 'half', 'peek'] as const;

const CLIP: ViewStyle = { overflow: 'hidden' };
// The sheet stands at the top of the root and is moved down from there.
const SHEET: ViewStyle = {
  position: 'absolute',
  top: 0,
  left: 0,
  right: 0,
  borderTopLeftRadius: radius.card,
  borderTopRightRadius: radius.card,
};
// More of the sheet's ground under its foot: the spring that lands the sheet at full carries it a
// little past, and the map must not show under it.
const UNDER: ViewStyle = { position: 'absolute', top: '100%', left: 0, right: 0 };
// The root of the gesture is as high as what it holds, not the screen.
const HANDLE_ROOT: ViewStyle = { alignSelf: 'stretch' };
const GRABBER_ROW: ViewStyle = { alignItems: 'center', paddingTop: space.x2 };
const GRABBER: ViewStyle = {
  width: size.sheetGrabber.width,
  height: size.sheetGrabber.height,
  borderRadius: radius.full,
};
const GRABBER_DRAWN = { width: size.sheetGrabber.width, height: size.sheetGrabber.height };

/** useAnimatedStyle, given its dependency array only where the library reads it (D-838). */
function useDrawn(updater: () => ViewStyle, dependencies: unknown[]): AnimatedStyle {
  return useAnimatedStyle(updater, isWorkletFunction(updater) ? undefined : dependencies);
}

/** The detent a top stands at: the one it equals, else the nearest. */
function detentAt(top: number, tops: Tops): Detent {
  let nearest: Detent = 'full';
  for (const detent of DETENTS) {
    if (Math.abs(tops[detent] - top) < Math.abs(tops[nearest] - top)) {
      nearest = detent;
    }
  }
  return nearest;
}

type SheetProps = MapSheetProps & {
  /** The height of the box the sheet moves in. */
  height: number;
};

/**
 * The sheet itself, once the height of its box is known. It is as high as the box and is moved
 * down by `top`, so what shows of it is `height - top`; nothing but that one transform follows the
 * finger, and nothing inside it is laid out again until it has settled (MO-sheet).
 */
function Sheet({
  place,
  offices,
  more = null,
  groups,
  status,
  emptyText,
  retry = null,
  caution,
  onSwipePlace,
  onHoverOffice,
  onCoveredHeightChange,
  closeLabel,
  backName = null,
  onClose,
  onDismiss = onClose,
  initialDetent = 'half',
  halfHeight,
  leaving = false,
  onLeft,
  testID,
  height,
}: SheetProps): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation('common');
  const { gutter } = useBreakpoint();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scrollNode = useCallback(
    (): unknown => scrollRef.current?.getScrollableNode() ?? null,
    [scrollRef],
  );
  // The browser alone makes the rows a stop: only while they hold no control of their own.
  const scrollFocused = useScrollAreaFocus(scrollNode, true, null);
  const reduced = useReducedMotion();
  const { value: top, settle } = useSettleValue(height);

  /** The measured height of the grabber zone with the header, and of the first thing under it. */
  const [handleHeight, setHandleHeight] = useState<number | null>(null);
  const [firstHeight, setFirstHeight] = useState<number | null>(null);
  /** The detent the sheet stands at, or is rising to. */
  const [detent, setDetent] = useState<Detent>(initialDetent);
  /** The sheet has settled once: it can be dragged, and it follows its box. */
  const [opened, setOpened] = useState(false);
  const [wasLeaving, setWasLeaving] = useState(leaving);
  if (wasLeaving !== leaving) {
    setWasLeaving(leaving);
    // The next place starts as the first one did.
    if (leaving) setDetent(initialDetent);
  }

  const half = Math.round(Math.min(height / 2, halfHeight ?? height));
  // The peek shows the header and one row, and never more than the half detent.
  const peekHeight =
    handleHeight === null || firstHeight === null
      ? null
      : Math.min(handleHeight + firstHeight, half);
  const tops = useMemo<Tops | null>(
    () =>
      peekHeight === null ? null : { full: 0, half: height - half, peek: height - peekHeight },
    [height, half, peekHeight],
  );
  const target = tops === null ? null : tops[detent];

  /** What the caller asked for, as the callbacks that outlive a render read it. */
  const now = { onDismiss, onCoveredHeightChange, onSwipePlace, leaving, onLeft, tops, height };
  const latest = useRef(now);
  useEffect(() => {
    latest.current = now;
  });
  /** Where the sheet last settled, in the box it settled in; null until it has. */
  const settled = useRef<{ height: number; top: number } | null>(null);
  const rising = useRef(false);
  /** The finger has thrown the sheet away, and it is sliding there on its own. */
  const thrown = useRef(false);
  /** It has slid out of the box. */
  const out = useRef(false);
  const reported = useRef(0);

  // What the worklets read of the box.
  const frame = useSharedValue({ height, half: 0, peek: height, peekHeight: 0 });
  const startTop = useSharedValue(height);
  const vertical = useSharedValue(true);
  /** Where the finger went down, on the screen. */
  const downX = useSharedValue(0);
  const downY = useSharedValue(0);

  const report = useCallback((covered: number): void => {
    reported.current = covered;
    latest.current.onCoveredHeightChange?.(covered);
  }, []);

  const onSettled = useCallback(
    (to: number): void => {
      const at = latest.current;
      if (at.leaving) return;
      settled.current = { height: at.height, top: to };
      if (at.tops !== null) {
        setDetent(detentAt(to, at.tops));
      }
      setOpened(true);
      report(at.height - to);
    },
    [report],
  );

  // Only a sheet whose place is still gone when it is out of the box has left: another may have come.
  const onGone = useCallback((): void => {
    out.current = true;
    if (latest.current.leaving) latest.current.onLeft?.();
  }, []);

  // What the drag asks for is asked at the release: the map moves with the sheet, not after it.
  const onThrown = useCallback((): void => {
    thrown.current = true;
    latest.current.onDismiss();
  }, []);

  const swipe = useCallback((direction: 'next' | 'previous'): void => {
    latest.current.onSwipePlace?.(direction);
  }, []);

  useEffect(() => {
    if (!leaving) return;
    report(0);
    // Whatever comes next rises from where the sheet is then.
    rising.current = false;
    settled.current = null;
    if (!thrown.current) {
      scheduleOnUI(settle, height, 'standard', onGone);
      return;
    }
    thrown.current = false;
    if (out.current) latest.current.onLeft?.();
  }, [leaving, height, settle, onGone, report]);

  useEffect(() => {
    if (tops === null || target === null || leaving) {
      return;
    }
    frame.set({ height, half: tops.half, peek: tops.peek, peekHeight: height - tops.peek });
    if (!rising.current) {
      // MO-sheet: the sheet rises once its content is laid out.
      rising.current = true;
      out.current = false;
      scheduleOnUI(settle, target, 'standard', onSettled);
      return;
    }
    const last = settled.current;
    if (!opened || last === null || (last.height === height && last.top === target)) {
      return;
    }
    // The box or the peek changed under a settled sheet: it stands at the same detent's new top.
    settled.current = { height, top: target };
    top.set(target);
    report(height - target);
  }, [tops, target, height, opened, leaving, frame, top, settle, onSettled, report]);

  // The screen removes the sheet when the selection is cleared: the map gets its room back.
  useEffect(
    () => () => {
      if (reported.current !== 0) {
        report(0);
      }
    },
    [report],
  );

  const pan = usePanGesture({
    minDistance: SLOP,
    // From the moment the detents are known: a sheet still rising can be caught.
    enabled: tops !== null,
    onBegin: (event) => {
      'worklet';
      downX.set(event.absoluteX);
      downY.set(event.absoluteY);
    },
    onActivate: (event) => {
      'worklet';
      // The gesture starts once the finger has travelled the slop, and the travel is counted from
      // there. The way the finger went to get there is the axis of the whole gesture.
      vertical.set(
        Math.abs(event.absoluteY - downY.get()) >= Math.abs(event.absoluteX - downX.get()),
      );
      startTop.set(top.get());
    },
    onUpdate: (event) => {
      'worklet';
      if (!vertical.get()) return;
      top.set(Math.min(Math.max(startTop.get() + event.translationY, 0), frame.get().height));
    },
    onDeactivate: (event) => {
      'worklet';
      const box = frame.get();
      if (!vertical.get()) {
        const across = event.translationX;
        if (
          !event.canceled &&
          Math.abs(across) >= SWIPE &&
          Math.abs(across) > Math.abs(event.translationY)
        ) {
          scheduleOnRN(swipe, across < 0 ? 'next' : 'previous');
        }
        return;
      }
      const at = top.get();
      // Where the sheet would be a moment after the release, at the speed it was let go.
      const projected = event.canceled ? at : at + (event.velocityY * AHEAD_MS) / 1000;
      if (!event.canceled && box.height - projected < box.peekHeight / 2) {
        settle(box.height, 'standard', onGone);
        scheduleOnRN(onThrown);
        return;
      }
      let to = 0;
      if (Math.abs(box.half - projected) < Math.abs(to - projected)) to = box.half;
      if (Math.abs(box.peek - projected) < Math.abs(to - projected)) to = box.peek;
      settle(to, 'standard', onSettled);
    },
  });

  const moved = useDrawn(() => {
    'worklet';
    return { transform: [{ translateY: top.get() }] };
  }, [top]);
  // MO-sheet under reduced motion: the sheet is in place at once and its content fades in.
  const fade = useFade(reduced ? opened : true);

  // The list is laid out to the foot of the sheet, so a drag upward uncovers rows that are already
  // drawn. What stands under the box at the settled detent is added after the last row, so every
  // row can be scrolled into view; it changes only once the sheet has settled.
  const hidden = target ?? 0;

  return (
    <Animated.View
      style={[
        SHEET,
        { height, backgroundColor: theme.color.surface },
        elevationStyle(theme.name, 'overlay'),
        moved,
      ]}
      testID={`${testID}-sheet`}
    >
      <Animated.View style={[FILL, fade]} testID={`${testID}-content`}>
        {/* A gesture needs a root view above it, and this component cannot know that its caller has one. */}
        <GestureHandlerRootView style={HANDLE_ROOT}>
          <GestureDetector gesture={pan}>
            <View
              collapsable={false}
              testID={`${testID}-handle`}
              onLayout={(event) => {
                setHandleHeight(event.nativeEvent.layout.height);
              }}
            >
              <View style={GRABBER_ROW}>
                <Pressable
                  role="button"
                  label={detent === 'full' ? t('ui.mapSheet.collapse') : t('ui.mapSheet.expand')}
                  state={{ expanded: detent === 'full' }}
                  onPress={() => {
                    if (tops === null) return;
                    scheduleOnUI(
                      settle,
                      detent === 'full' ? tops.half : tops.full,
                      'standard',
                      onSettled,
                    );
                  }}
                  drawn={GRABBER_DRAWN}
                  radius={radius.full}
                  testID={`${testID}-grabber`}
                >
                  <View style={[GRABBER, { backgroundColor: theme.color.rule }]} />
                </Pressable>
              </View>
              <Header
                place={place}
                counting={status === 'loading'}
                closeLabel={closeLabel}
                backName={backName}
                onClose={onClose}
                testID={testID}
                gutter={gutter}
                {...(onSwipePlace === undefined ? {} : { onSwipePlace })}
              />
            </View>
          </GestureDetector>
        </GestureHandlerRootView>
        <View style={FILL} testID={`${testID}-list`}>
          <ScrollView
            ref={scrollRef}
            style={scrollAreaRing(theme, scrollFocused)}
            nestedScrollEnabled={true}
            scrollIndicatorInsets={{ bottom: hidden }}
            showsVerticalScrollIndicator={false}
          >
            <Content
              offices={offices}
              more={more}
              {...(groups === undefined ? {} : { groups })}
              status={status}
              emptyText={emptyText}
              retry={retry}
              caution={caution}
              onHoverOffice={onHoverOffice}
              testID={testID}
              gutter={gutter}
              onFirstHeight={setFirstHeight}
            />
            <View style={{ height: hidden }} testID={`${testID}-foot`} />
          </ScrollView>
        </View>
      </Animated.View>
      <View
        style={[UNDER, { height, backgroundColor: theme.color.surface }]}
        pointerEvents="none"
      />
    </Animated.View>
  );
}

/** The compact and medium form: the box the sheet moves in, laid over the map's box. */
function SheetBox(props: MapSheetProps): JSX.Element {
  const [height, setHeight] = useState<number | null>(null);
  return (
    // Touches that land on no part of the sheet go to the map under it.
    <View
      style={[StyleSheet.absoluteFill, CLIP]}
      pointerEvents={props.leaving === true ? 'none' : 'box-none'}
      // What slides away is nobody's to read any more.
      aria-hidden={props.leaving === true}
      importantForAccessibility={props.leaving === true ? 'no-hide-descendants' : 'auto'}
      {...dismissal(props.onClose)}
      testID={props.testID}
      onLayout={(event) => {
        setHeight(event.nativeEvent.layout.height);
      }}
    >
      {height === null || height <= 0 ? null : <Sheet {...props} height={height} />}
    </View>
  );
}

/**
 * C-MapSheet: the offices of the place selected on the map. On a phone and a tablet it is a sheet
 * over the map with three detents (a peek that shows the heading and one row, half, and full),
 * dragged by its grabber and its heading; it never dims the map, which stays in use above it, and
 * it tells the caller how much of the map it covers each time it settles. Closing it is told at the
 * press or the release, so the map moves together with it. On a desktop it is a
 * card beside the map with a close button. Swiping the heading sideways asks for the next or the
 * previous place. Its rows are its own: an office tile, the office, one line and its closing date,
 * with the lead issue's tile where the caller names one. A day count is never drawn without its
 * date.
 */
export function MapSheet(props: MapSheetProps): JSX.Element {
  const { breakpoint } = useBreakpoint();
  return breakpoint === 'expanded' ? <MapPlacePanel {...props} /> : <SheetBox {...props} />;
}
