import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import {
  GestureDetector,
  GestureHandlerRootView,
  usePanGesture,
} from 'react-native-gesture-handler';
import type { PanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import type { SharedValue } from 'react-native-reanimated';
import { isWorkletFunction, scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { playHaptic } from '@/ui/haptic';
import { motion, usePulse, useReducedMotion, useSettleValue, useStamp } from '@/ui/motion';
import type { AnimatedStyle } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import { Icon } from './icon';
import { ListUnderContext } from './list-under';

export type PullToRefreshProps = {
  /** Called once when a pull is let go at or past the threshold. */
  onRefresh: () => void;
  /** The refresh is running: after a pull, the band stays open and its square pulses until it ends. */
  refreshing: boolean;
  /** The list's vertical scroll offset, which C-List writes: a pull starts only at the top. */
  scrollOffset: SharedValue<number>;
  testID: string;
  /**
   * Draws the band open at this distance with no gesture attached: the gallery and the tests. At or
   * past the threshold it is held as after a release.
   */
  previewDistance?: number;
  /** The list. */
  children: ReactNode;
};

// A worklet takes what it reads with it: these are numbers, not the token table.
const THRESHOLD = size.pullThreshold;
const MAX = size.pullMax;
const HALF_SQUARE = size.pullIndicator / 2;
/** How far the finger travels down before a pull starts, and up before it is given up. */
const SLOP = space.x2;

const ROOT: ViewStyle = { flex: 1, overflow: 'hidden' };
// The band is as high as the farthest pull and stands above the top edge until it is pulled down.
const BAND: ViewStyle = {
  position: 'absolute',
  top: 0,
  left: 0,
  right: 0,
  height: MAX,
  alignItems: 'center',
  overflow: 'hidden',
};
const CONTENT: ViewStyle = { flex: 1 };
const SQUARE: ViewStyle = {
  width: size.pullIndicator,
  height: size.pullIndicator,
  alignItems: 'center',
  justifyContent: 'center',
  borderWidth: rule.control,
  borderRadius: radius.small,
};

/** The pull's gesture, for the scroll view of the list inside it. */
const PullGestureContext = createContext<PanGesture | null>(null);

/**
 * The pan of the C-PullToRefresh around the caller, or null outside one. C-List's scroll view runs
 * with it: a pan that is not simultaneous with the scroll would swallow it.
 */
export function usePullGesture(): PanGesture | null {
  return useContext(PullGestureContext);
}

/** useAnimatedStyle, given its dependency array only where the library reads it (D-838). */
function useDrawn(updater: () => ViewStyle, dependencies: unknown[]): AnimatedStyle {
  return useAnimatedStyle(updater, isWorkletFunction(updater) ? undefined : dependencies);
}

type FrameProps = {
  /** How far the content is pulled down, from 0 to the farthest pull. */
  distance: SharedValue<number>;
  /** The band is held open after a release past the threshold. */
  holding: boolean;
  refreshing: boolean;
  /** Each new value lands the square once. */
  stampKey: number;
  /** The live pull's pan; a preview has none. */
  gesture: PanGesture | null;
  testID: string;
  children: ReactNode;
};

/**
 * What a pull draws: the band with its square, and the content under it. Only transforms and
 * opacity follow the distance, each on one view, so nothing is laid out while pulling.
 */
function Frame({
  distance,
  holding,
  refreshing,
  stampKey,
  gesture,
  testID,
  children,
}: FrameProps): JSX.Element {
  const theme = useTheme();
  const reduced = useReducedMotion();
  // The band opens under what the screen lays over the list.
  const covered = useContext(ListUnderContext)?.room ?? 0;

  const content = useDrawn(() => {
    'worklet';
    return { transform: [{ translateY: distance.get() }] };
  }, [distance]);
  // The band's lower edge follows the content's upper edge, so only the pulled room shows. With
  // nothing pulled it is not drawn at all: a phone that does not clip it to the list would show the
  // square's upper half over the list's top edge.
  const band = useDrawn(() => {
    'worklet';
    const pulled = distance.get();
    return { opacity: pulled > 0 ? 1 : 0, transform: [{ translateY: pulled - MAX }] };
  }, [distance]);
  // The square stands in the middle of the pulled room.
  const place = useDrawn(() => {
    'worklet';
    return { transform: [{ translateY: MAX - distance.get() / 2 - HALF_SQUARE }] };
  }, [distance]);
  // The check grows with the pull; under reduced motion it appears at the threshold.
  const check = useDrawn(() => {
    'worklet';
    const pulled = distance.get();
    if (reduced) return { opacity: pulled >= THRESHOLD ? 1 : 0 };
    return { transform: [{ scale: Math.min(Math.max(pulled / THRESHOLD, 0), 1) }] };
  }, [distance, reduced]);
  // MO-pull-to-refresh: the square lands once, then waits on the loading pulse.
  const stamp = useStamp(stampKey, { scale: motion.scale.like });
  const pulse = usePulse(holding && refreshing);

  const pulled = (
    <Animated.View style={[CONTENT, content]} testID={`${testID}-content`}>
      {children}
    </Animated.View>
  );
  const drawn = (
    <>
      <Animated.View
        style={[BAND, covered > 0 ? { top: covered } : null, band]}
        testID={`${testID}-band`}
        pointerEvents="none"
        aria-hidden={true}
        accessibilityElementsHidden={true}
        importantForAccessibility="no-hide-descendants"
      >
        <Animated.View style={place} testID={`${testID}-indicator`}>
          <Animated.View style={stamp}>
            <Animated.View style={pulse} testID={`${testID}-square`}>
              <View style={[SQUARE, { borderColor: theme.color.rule }]}>
                <Animated.View style={check} testID={`${testID}-check`}>
                  <Icon name="check" size="small" tone="primary" />
                </Animated.View>
              </View>
            </Animated.View>
          </Animated.View>
        </Animated.View>
      </Animated.View>
      {gesture === null ? pulled : <GestureDetector gesture={gesture}>{pulled}</GestureDetector>}
    </>
  );

  if (gesture === null) {
    return (
      <View style={ROOT} testID={testID}>
        {drawn}
      </View>
    );
  }
  // A gesture needs a root view above it, and this component cannot know that its caller has one.
  return (
    <GestureHandlerRootView style={ROOT} testID={testID}>
      <PullGestureContext.Provider value={gesture}>{drawn}</PullGestureContext.Provider>
    </GestureHandlerRootView>
  );
}

/** The band open at a fixed distance, with no gesture: a specimen. */
function Preview({
  distance: open,
  refreshing,
  testID,
  children,
}: {
  distance: number;
  refreshing: boolean;
  testID: string;
  children: ReactNode;
}): JSX.Element {
  const distance = useSharedValue(open);

  useEffect(() => {
    distance.set(open);
  }, [open, distance]);

  return (
    <Frame
      distance={distance}
      holding={open >= THRESHOLD}
      refreshing={refreshing}
      stampKey={0}
      gesture={null}
      testID={testID}
    >
      {children}
    </Frame>
  );
}

/** The pull itself: a pan that runs with the list's scroll. */
function Live({
  onRefresh,
  refreshing,
  scrollOffset,
  testID,
  children,
}: Omit<PullToRefreshProps, 'previewDistance'>): JSX.Element {
  const { value: distance, settle } = useSettleValue(0);
  const [holding, setHolding] = useState(false);
  const [stampKey, setStampKey] = useState(0);
  /** When the last pull was let go past the threshold, as Date.now() gave it. */
  const releasedAt = useRef(0);
  const refresh = useRef(onRefresh);
  /** Where the finger was when this pull started; null while the list is not at its top. */
  const anchor = useSharedValue<number | null>(null);
  /** The threshold was crossed in this gesture: the haptic plays once. */
  const crossed = useSharedValue(false);

  useEffect(() => {
    refresh.current = onRefresh;
  }, [onRefresh]);

  const onArmedRelease = useCallback((): void => {
    releasedAt.current = Date.now();
    setHolding(true);
    setStampKey((key) => key + 1);
    refresh.current();
  }, []);

  const pan = usePanGesture({
    // Downward only: an upward drag is the list's.
    activeOffsetY: SLOP,
    failOffsetY: -SLOP,
    enabled: !holding,
    onActivate: (event) => {
      'worklet';
      crossed.set(false);
      anchor.set(scrollOffset.get() <= 0 ? event.translationY : null);
    },
    onUpdate: (event) => {
      'worklet';
      let from = anchor.get();
      if (from === null) {
        // The list is still coming down to its top: the pull starts where it arrives.
        if (scrollOffset.get() > 0) return;
        from = event.translationY;
        anchor.set(from);
      }
      // The content follows the finger at half speed, up to the farthest pull.
      const pulled = Math.min(Math.max((event.translationY - from) / 2, 0), MAX);
      distance.set(pulled);
      if (!crossed.get() && pulled >= THRESHOLD) {
        crossed.set(true);
        scheduleOnRN(playHaptic, 'light');
      }
    },
    onDeactivate: (event) => {
      'worklet';
      anchor.set(null);
      if (!event.canceled && distance.get() >= THRESHOLD) {
        // Held open at the threshold while the refresh runs.
        scheduleOnRN(onArmedRelease);
        settle(THRESHOLD, 'snap');
      } else {
        settle(0, 'snap');
      }
    },
  });

  const returned = useCallback((): void => {
    setHolding(false);
  }, []);

  // The return: once the refresh has ended, and not before the square has landed.
  useEffect(() => {
    if (!holding || refreshing) return undefined;
    const wait = Math.max(0, motion.duration.rise - (Date.now() - releasedAt.current));
    const timer = setTimeout(() => {
      scheduleOnUI(settle, 0, 'snap', returned);
    }, wait);
    return () => {
      clearTimeout(timer);
    };
  }, [holding, refreshing, settle, returned]);

  return (
    <Frame
      distance={distance}
      holding={holding}
      refreshing={refreshing}
      stampKey={stampKey}
      gesture={pan}
      testID={testID}
    >
      {children}
    </Frame>
  );
}

/**
 * C-PullToRefresh: the ballot being marked. Pulling a list down at its top opens a band holding a
 * square whose check grows with the pull. Let go at or past the threshold, it calls `onRefresh`, the
 * square lands once and waits on the loading pulse until `refreshing` is false, and the list
 * returns; let go short of it, the list returns. C-List decides where it mounts. A refresh that
 * did not come from a pull draws nothing.
 */
export function PullToRefresh({
  onRefresh,
  refreshing,
  scrollOffset,
  testID,
  previewDistance,
  children,
}: PullToRefreshProps): JSX.Element {
  if (previewDistance !== undefined) {
    return (
      <Preview distance={previewDistance} refreshing={refreshing} testID={testID}>
        {children}
      </Preview>
    );
  }
  return (
    <Live onRefresh={onRefresh} refreshing={refreshing} scrollOffset={scrollOffset} testID={testID}>
      {children}
    </Live>
  );
}
