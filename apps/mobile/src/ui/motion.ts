// Motion presets as hooks (DS-motion). Lint rule citizenrun/tokens-only is off here.
// Timed state changes are CSS transitions on a Reanimated view; springs, sequences and loops are
// worklets. Both run the same way on every platform, and only transform and opacity move, with the
// one exception of a ring's arc, whose stroke offset is drawn to its value.
import { motion, REDUCED_MOTION_SPEC } from '@citizenrun/shared';
import type { SpringName } from '@citizenrun/shared';
import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { ComponentProps, JSX, ReactNode } from 'react';
import { AccessibilityInfo, AppState } from 'react-native';
import type { GestureResponderEvent, PointerEvent, ViewProps, ViewStyle } from 'react-native';
import {
  cancelAnimation,
  cubicBezier,
  Easing,
  makeMutable,
  ReduceMotion,
  useAnimatedProps,
  useAnimatedStyle,
  useReducedMotion as useReducedMotionAtStart,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import type Animated from 'react-native-reanimated';
import type { SharedValue } from 'react-native-reanimated';
import { isWorkletFunction, scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { opacity } from './tokens';

export { motion, MOTION_SPECS, resolveMotion } from '@citizenrun/shared';
export type { MotionId, MotionSpec, SpringName, EasingName } from '@citizenrun/shared';

/** What a Reanimated view takes as its style: the value every hook here returns. */
export type AnimatedStyle = ComponentProps<typeof Animated.View>['style'];

// The hooks below have already chosen the reduced form, so no animation here asks the library to
// shorten itself: it would end the reduced fade at once.
const NEVER = ReduceMotion.Never;

/** easeOut as a CSS transition timing function. */
const EASE_OUT_CSS = cubicBezier(...motion.easeOut);
/** easeOut for a worklet's timed run. */
const EASE_OUT = Easing.bezier(...motion.easeOut);
/** easing.entrance as a CSS transition timing function: the entrance, the press, the dialog's scale. */
const ENTRANCE_CSS = cubicBezier(...motion.easing.entrance);
/** easing.entrance for a worklet's timed run: the ring and meter fills. */
const ENTRANCE = Easing.bezier(...motion.easing.entrance);
/** easing.drift as a function of a leg's progress, read inside the drift and float worklets. */
const DRIFT_EASE = Easing.bezierFn(...motion.easing.drift);

/** The length of the one fade every preset becomes under reduced motion. */
const REDUCED_FADE_MS = REDUCED_MOTION_SPEC.durationMs ?? motion.duration.fade;
const REDUCED_FADE = { duration: REDUCED_FADE_MS, easing: EASE_OUT, reduceMotion: NEVER };

const STAMP_SPRING = { ...motion.spring.stamp, reduceMotion: NEVER };
const SNAP_SPRING = { ...motion.spring.snap, reduceMotion: NEVER };
const STANDARD_SPRING = { ...motion.spring.standard, reduceMotion: NEVER };
/** The springs by name, for a hook that is told which one to settle on. */
const SPRINGS = { standard: STANDARD_SPRING, snap: SNAP_SPRING, stamp: STAMP_SPRING } as const;

const PULSE_HALF = { duration: motion.duration.pulse / 2, easing: EASE_OUT, reduceMotion: NEVER };

const DIP_HALF = { duration: motion.duration.flagDip / 2, easing: EASE_OUT, reduceMotion: NEVER };

/** A cut: the value is at its target on the next frame. */
const CUT = { duration: 0, reduceMotion: NEVER };

/**
 * useAnimatedStyle, given its dependency array only where the library reads it (06a section 6.2 rule 9,
 * D-838). Every app build runs the worklets Babel plugin, which gives the worklet its own list of what it
 * reads, and native Reanimated warns about an array it then ignores. The component tests run without the
 * plugin, where the array is the only way the library learns the dependencies. The updater carries the
 * `'worklet'` directive, because the plugin turns only the functions given straight to Reanimated's own
 * hooks into worklets without it.
 */
function useWorkletStyle(updater: () => ViewStyle, dependencies: unknown[]): AnimatedStyle {
  return useAnimatedStyle(updater, isWorkletFunction(updater) ? undefined : dependencies);
}

// The system's reduced-motion setting while the app runs. Reanimated's hook gives the value at start
// only; React Native's AccessibilityInfo (prefers-reduced-motion on the web) reports each change. One
// subscription serves the whole app while any component listens.
let systemReduced: boolean | null = null;
let systemSubscription: { remove: () => void } | null = null;
let changeSeen = false;
const systemListeners = new Set<() => void>();

function setSystemReduced(next: boolean): void {
  if (systemReduced === next) return;
  systemReduced = next;
  for (const listener of systemListeners) {
    listener();
  }
}

function subscribeSystemReduced(listener: () => void): () => void {
  systemListeners.add(listener);
  if (systemSubscription === null) {
    changeSeen = false;
    systemSubscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (next) => {
      changeSeen = true;
      setSystemReduced(next);
    });
    // The setting may have changed while nothing listened; a change reported meanwhile is newer.
    AccessibilityInfo.isReduceMotionEnabled().then(
      (next) => {
        if (!changeSeen) setSystemReduced(next);
      },
      () => undefined,
    );
  }
  return () => {
    systemListeners.delete(listener);
    if (systemListeners.size === 0 && systemSubscription !== null) {
      systemSubscription.remove();
      systemSubscription = null;
    }
  };
}

function systemReducedSnapshot(): boolean | null {
  return systemReduced;
}

function noSnapshotOnServer(): null {
  return null;
}

const ReducedMotionContext = createContext<boolean | null>(null);

/** Forces reduced motion on (true) or off (false) for the tree under it; null follows the system. */
export function ReducedMotionOverride(props: {
  value: boolean | null;
  children: ReactNode;
}): JSX.Element {
  return createElement(ReducedMotionContext.Provider, { value: props.value }, props.children);
}

/**
 * The nearest ReducedMotionOverride's value when it is not null, else the system's reduced-motion setting,
 * followed while the app runs.
 */
export function useReducedMotion(): boolean {
  const override = useContext(ReducedMotionContext);
  const atStart = useReducedMotionAtStart();
  const live = useSyncExternalStore(
    subscribeSystemReduced,
    systemReducedSnapshot,
    noSnapshotOnServer,
  );
  return override ?? live ?? atStart;
}

/**
 * MO-press. Spread `handlers` on the press target and `style` on a Reanimated view holding the content.
 * `kind` 'icon' scales to motion.scale.pressIcon (an icon button), 'control' (the default) to
 * motion.scale.press. A scale only: nothing moves. `forcedPressed` shows the pressed state without a
 * press. Under reduced motion nothing scales and `swapsFill` tells the control to show its pressed
 * fill instead (PC6A-21).
 */
export function usePressMotion(
  kind: 'control' | 'icon' = 'control',
  forcedPressed?: boolean,
): {
  style: AnimatedStyle;
  handlers: { onPressIn: () => void; onPressOut: () => void };
  /** True between onPressIn and onPressOut, or while forcedPressed is true. */
  isPressed: boolean;
  /** isPressed under reduced motion: the control shows its pressed fill swap instead of scaling. */
  swapsFill: boolean;
} {
  const reduced = useReducedMotion();
  const [pressed, setPressed] = useState(false);
  const isPressed = pressed || forcedPressed === true;
  const pressedScale = reduced
    ? motion.reduced.pressScale
    : kind === 'icon'
      ? motion.scale.pressIcon
      : motion.scale.press;
  return {
    style: {
      transitionProperty: 'transform',
      transitionDuration: motion.duration.press,
      transitionTimingFunction: ENTRANCE_CSS,
      transform: [{ scale: isPressed ? pressedScale : 1 }],
    },
    handlers: {
      onPressIn: () => {
        setPressed(true);
      },
      onPressOut: () => {
        setPressed(false);
      },
    },
    isPressed,
    swapsFill: isPressed && reduced,
  };
}

/**
 * Lands on `stamp` from a starting scale each time `playKey` changes to a non-null value: MO-like,
 * MO-follow, MO-run. Nothing plays on mount. Under reduced motion the view fades in once at its
 * final size instead.
 */
export function useStamp(playKey: string | number | null, from: { scale: number }): AnimatedStyle {
  const reduced = useReducedMotion();
  const scale = useSharedValue(1);
  const fade = useSharedValue(1);
  const seenKey = useRef(playKey);
  const fromScale = from.scale;

  useEffect(() => {
    if (seenKey.current === playKey) return;
    seenKey.current = playKey;
    if (playKey === null) return;
    if (reduced) {
      fade.set(0);
      fade.set(withTiming(1, REDUCED_FADE));
      return;
    }
    scale.set(fromScale);
    scale.set(withSpring(1, STAMP_SPRING));
  }, [playKey, reduced, fromScale, scale, fade]);

  return useWorkletStyle(() => {
    'worklet';
    return reduced ? { opacity: fade.get() } : { transform: [{ scale: scale.get() }] };
  }, [reduced, fade, scale]);
}

/**
 * An animated style whose scale runs from `fromScale` to 1 on motion.spring.standard each time `playKey`
 * changes to a non-null value. Nothing plays on mount. Scale 1 with no animation under reduced motion
 * and while `playKey` is null.
 */
export function useSpringScale(playKey: string | number | null, fromScale: number): AnimatedStyle {
  const reduced = useReducedMotion();
  const scale = useSharedValue(1);
  const seenKey = useRef(playKey);

  useEffect(() => {
    if (seenKey.current === playKey) return;
    seenKey.current = playKey;
    if (playKey === null || reduced) return;
    scale.set(fromScale);
    scale.set(withSpring(1, STANDARD_SPRING));
  }, [playKey, reduced, fromScale, scale]);

  return useWorkletStyle(() => {
    'worklet';
    return { transform: [{ scale: scale.get() }] };
  }, [scale]);
}

/**
 * Rises `distance` and fades in over `durationMs` on easeOut when `play` turns true: numbers, bubbles.
 * Under reduced motion it is the one short fade, with no rise.
 */
export function useRise(play: boolean, distance: number, durationMs: number): AnimatedStyle {
  const reduced = useReducedMotion();
  if (reduced) {
    return {
      transitionProperty: 'opacity',
      transitionDuration: REDUCED_FADE_MS,
      transitionTimingFunction: EASE_OUT_CSS,
      opacity: play ? 1 : 0,
    };
  }
  return {
    transitionProperty: ['opacity', 'transform'],
    transitionDuration: durationMs,
    transitionTimingFunction: EASE_OUT_CSS,
    opacity: play ? 1 : 0,
    transform: [{ translateY: play ? 0 : distance }],
  };
}

/**
 * MO-sheet for the sheet this app draws itself: it rises by its own height from under the bottom
 * edge over motion.duration.sheet when `shown` turns true, and leaves the same way. Under reduced
 * motion it does not move: it is the one short fade.
 */
export function useSheetRise(shown: boolean): AnimatedStyle {
  const reduced = useReducedMotion();
  if (reduced) {
    return {
      transitionProperty: 'opacity',
      transitionDuration: REDUCED_FADE_MS,
      transitionTimingFunction: EASE_OUT_CSS,
      opacity: shown ? 1 : 0,
    };
  }
  return {
    transitionProperty: 'transform',
    transitionDuration: motion.duration.sheet,
    transitionTimingFunction: EASE_OUT_CSS,
    transform: [{ translateY: shown ? '0%' : '100%' }],
  };
}

/** Opacity 0 to 1 over `durationMs` (default motion.duration.fade) on easeOut when `visible` changes. */
export function useFade(visible: boolean, durationMs?: number): AnimatedStyle {
  return {
    transitionProperty: 'opacity',
    transitionDuration: durationMs ?? motion.duration.fade,
    transitionTimingFunction: EASE_OUT_CSS,
    opacity: visible ? 1 : 0,
  };
}

/**
 * Cuts each of `count` children on, one every `stepMs`, when `play` turns true: pips, ticks. Every
 * child is off until then. Under reduced motion they all fade in together, once.
 *
 * `count` must not change for the life of the component: the values behind the children are made
 * once, for the first count.
 */
export function useStagger(
  count: number,
  stepMs: number,
  play: boolean,
): (index: number) => AnimatedStyle {
  const reduced = useReducedMotion();
  // One opacity per child, held in state: a hook per child would be a hook in a loop.
  const [shown] = useState(() => Array.from({ length: count }, () => makeMutable(0)));

  useEffect(
    () => () => {
      for (const value of shown) {
        cancelAnimation(value);
      }
    },
    [shown],
  );

  useEffect(() => {
    if (!play) return;
    shown.forEach((value, index) => {
      value.set(
        reduced
          ? withTiming(1, REDUCED_FADE)
          : withDelay(index * stepMs, withTiming(1, CUT), NEVER),
      );
    });
  }, [play, reduced, stepMs, shown]);

  return (index) => ({ opacity: shown[index] });
}

// One clock for the whole app: every skeleton pulses in step, and the loop runs only while one shows.
const pulseClock = makeMutable(1);
let pulseCallers = 0;

function joinPulse(): () => void {
  pulseCallers += 1;
  if (pulseCallers === 1) {
    pulseClock.set(
      withRepeat(
        withSequence(NEVER, withTiming(opacity.skeletonLow, PULSE_HALF), withTiming(1, PULSE_HALF)),
        -1,
        false,
        undefined,
        NEVER,
      ),
    );
  }
  return () => {
    pulseCallers -= 1;
    if (pulseCallers === 0) {
      cancelAnimation(pulseClock);
      pulseClock.set(1);
    }
  };
}

/**
 * The loading pulse between 1 and opacity.skeletonLow on motion.duration.pulse (MO-loading). At
 * opacity 1 while `active` is false. Under reduced motion nothing pulses: a skeleton is still at
 * opacity 1 ('still', the default), and a control that is waiting ('held') is drawn at
 * opacity.skeletonLow for as long as it waits, the pulse's low point held, so the wait shows
 * without moving.
 */
export function usePulse(active: boolean, whenReduced: 'still' | 'held' = 'still'): AnimatedStyle {
  const reduced = useReducedMotion();
  const pulses = active && !reduced;
  const resting = active && reduced && whenReduced === 'held' ? opacity.skeletonLow : 1;

  useEffect(() => {
    if (!pulses) return undefined;
    return joinPulse();
  }, [pulses]);

  return useWorkletStyle(() => {
    'worklet';
    return { opacity: pulses ? pulseClock.get() : resting };
  }, [pulseClock, pulses, resting]);
}

/**
 * A value a gesture writes on the UI thread and that settles on a named spring: C-PullToRefresh's
 * pull (MO-pull-to-refresh) and C-MapSheet's drag (MO-sheet). Nothing but the number is animated.
 *
 * `settle` is a worklet, the same function for the life of the component. It springs `value` to `to`
 * on motion.spring[spring]; under reduced motion it sets `value` at once. It calls `onDone(to)` on the
 * JS thread when the value lands, and not when a later settle or a gesture write interrupts it. A
 * worklet calls it directly; the JS thread calls it through scheduleOnUI.
 */
export function useSettleValue(initial: number): {
  value: SharedValue<number>;
  settle: (to: number, spring: SpringName, onDone?: (to: number) => void) => void;
} {
  const reduced = useReducedMotion();
  const value = useSharedValue(initial);
  // The setting as a worklet can read it.
  const still = useSharedValue(reduced);

  useEffect(() => {
    still.set(reduced);
  }, [reduced, still]);

  const settle = useCallback(
    (to: number, spring: SpringName, onDone?: (to: number) => void): void => {
      'worklet';
      if (still.get()) {
        cancelAnimation(value);
        value.set(to);
        if (onDone !== undefined) scheduleOnRN(onDone, to);
        return;
      }
      value.set(
        withSpring(to, SPRINGS[spring], (finished) => {
          'worklet';
          if (finished === true && onDone !== undefined) scheduleOnRN(onDone, to);
        }),
      );
    },
    [value, still],
  );

  // A settle asked for just before the component goes would start after it has gone, with nothing to
  // end it: this waits its turn behind that one and stops the value.
  useEffect(
    () => () => {
      scheduleOnUI(() => {
        'worklet';
        cancelAnimation(value);
      });
    },
    [value],
  );

  return { value, settle };
}

/**
 * MO-deadline-ring's flag dip: opacity 1 to opacity.skeletonLow and back once, each half over
 * motion.duration.flagDip / 2 on easeOut, when `play` changes from false to true (a mount with `play`
 * false plays nothing). Opacity 1 with no animation under reduced motion.
 */
export function useDip(play: boolean): AnimatedStyle {
  const reduced = useReducedMotion();
  const dip = useSharedValue(1);
  const seenPlay = useRef(play);

  useEffect(() => {
    if (seenPlay.current === play) return;
    seenPlay.current = play;
    if (!play || reduced) return;
    dip.set(
      withSequence(NEVER, withTiming(opacity.skeletonLow, DIP_HALF), withTiming(1, DIP_HALF)),
    );
  }, [play, reduced, dip]);

  return useWorkletStyle(() => {
    'worklet';
    return { opacity: reduced ? 1 : dip.get() };
  }, [reduced, dip]);
}

// The visits that have opened, kept outside any screen: one returned to does not enter again.
const visitsEntered = new Set<string>();

const EntranceContext = createContext<string | null>(null);

/**
 * MO-entrance. Marks one screen visit: a screen renders it with the visit's key, a new key each time
 * the screen is opened and the same key while it is scrolled, refreshed or returned to. With a null
 * key, or outside a scope, nothing enters.
 */
export function EntranceScope(props: {
  visitKey: string | null;
  children: ReactNode;
}): JSX.Element {
  const { visitKey } = props;
  // After the blocks drawn with the visit have read it: one mounted later is drawn at rest.
  useEffect(() => {
    if (visitKey !== null) visitsEntered.add(visitKey);
  }, [visitKey]);
  return createElement(EntranceContext.Provider, { value: visitKey }, props.children);
}

type EntrancePhase = 'rest' | 'before' | 'entering';

function entrancePhase(visitKey: string | null): EntrancePhase {
  return visitKey !== null && !visitsEntered.has(visitKey) ? 'before' : 'rest';
}

/** A block the entrance leaves alone: drawn where it stands, with nothing to play. */
const AT_REST: AnimatedStyle = { opacity: 1, transform: [{ translateY: 0 }] };

/**
 * MO-entrance for the screen's top-level block at `index` (0 first): it fades in and rises
 * motion.distance.entrance over motion.duration.entrance on motion.easing.entrance, after
 * motion.duration.entranceDelay and one motion.duration.entranceStagger for each block before it, the
 * block at motion.count.entranceSteps - 1 and every later one together. Once per visit of the nearest
 * EntranceScope: a block mounted later in the same visit is drawn at rest. Under reduced motion it
 * is the one short fade, with no rise and no stagger.
 */
export function useEntrance(index: number): AnimatedStyle {
  const reduced = useReducedMotion();
  const visitKey = useContext(EntranceContext);
  const [visit, setVisit] = useState(() => ({ key: visitKey, phase: entrancePhase(visitKey) }));
  // A new visit of a block that stays mounted starts again from before its entrance.
  const current =
    visit.key === visitKey ? visit : { key: visitKey, phase: entrancePhase(visitKey) };
  if (current !== visit) setVisit(current);
  const { phase } = current;

  useEffect(() => {
    if (phase !== 'before') return undefined;
    // The block is drawn at its start first, so the entrance has somewhere to come from.
    const frame = requestAnimationFrame(() => {
      setVisit((drawn) =>
        drawn.key === visitKey && drawn.phase === 'before'
          ? { key: drawn.key, phase: 'entering' }
          : drawn,
      );
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [phase, visitKey]);

  if (phase === 'rest') return AT_REST;
  const entered = phase === 'entering';
  if (reduced) {
    return {
      transitionProperty: 'opacity',
      transitionDuration: REDUCED_FADE_MS,
      transitionTimingFunction: EASE_OUT_CSS,
      opacity: entered ? 1 : 0,
    };
  }
  const step = Math.min(Math.max(index, 0), motion.count.entranceSteps - 1);
  return {
    transitionProperty: ['opacity', 'transform'],
    transitionDuration: motion.duration.entrance,
    transitionTimingFunction: ENTRANCE_CSS,
    transitionDelay: motion.duration.entranceDelay + step * motion.duration.entranceStagger,
    opacity: entered ? 1 : 0,
    transform: [{ translateY: entered ? 0 : motion.distance.entrance }],
  };
}

/** How many gradient surfaces move at once (MO-drift). */
const MOVING_SURFACES = 2;

// The surfaces asking to move, in the order they asked, each with the number of its layers that ask.
// The first two hold a place; a later one waits at its first frame until one of them stops.
const surfacesAsking = new Map<object, number>();
const placeListeners = new Set<() => void>();

function tellPlaces(): void {
  for (const listener of [...placeListeners]) {
    listener();
  }
}

function subscribePlaces(listener: () => void): () => void {
  placeListeners.add(listener);
  return () => {
    placeListeners.delete(listener);
  };
}

function askForPlace(surface: object): () => void {
  surfacesAsking.set(surface, (surfacesAsking.get(surface) ?? 0) + 1);
  tellPlaces();
  return () => {
    const layers = (surfacesAsking.get(surface) ?? 1) - 1;
    if (layers > 0) {
      surfacesAsking.set(surface, layers);
    } else {
      surfacesAsking.delete(surface);
    }
    tellPlaces();
  };
}

function holdsPlace(surface: object): boolean {
  let place = 0;
  for (const asking of surfacesAsking.keys()) {
    if (asking === surface) return place < MOVING_SURFACES;
    place += 1;
  }
  return false;
}

function neverOnServer(): boolean {
  return false;
}

// The app is in the foreground. React Native's AppState follows the page's visibility on the web.
function subscribeAppState(listener: () => void): () => void {
  const subscription = AppState.addEventListener('change', listener);
  return () => {
    subscription.remove();
  };
}

function appInForeground(): boolean {
  return AppState.currentState !== 'background';
}

function foregroundOnServer(): boolean {
  return true;
}

// A touch or a pointer press held anywhere under a view that carries `ambientTouch`.
let touchHeld = false;
const touchListeners = new Set<() => void>();

function setTouchHeld(next: boolean): void {
  if (touchHeld === next) return;
  touchHeld = next;
  for (const listener of [...touchListeners]) {
    listener();
  }
}

function subscribeTouch(listener: () => void): () => void {
  touchListeners.add(listener);
  return () => {
    touchListeners.delete(listener);
  };
}

function touchIsHeld(): boolean {
  return touchHeld;
}

/** A finger reports through the touch events; the pointer events report a mouse or a pen. */
function isFinger(event: PointerEvent): boolean {
  return event.nativeEvent.pointerType === 'touch';
}

/**
 * Spread on the root view of a screen. It reports a touch or a pointer press held anywhere under
 * that view, and the gradient drift and the glow float hold their frame until it is released
 * (MO-drift): ambient motion gives way to the person's hand. A pointer that leaves the view while
 * it is pressed counts as released, since its release would not be heard there.
 */
export const ambientTouch: Pick<
  ViewProps,
  | 'onTouchStart'
  | 'onTouchEnd'
  | 'onTouchCancel'
  | 'onPointerDown'
  | 'onPointerUp'
  | 'onPointerCancel'
  | 'onPointerLeave'
> = {
  onTouchStart: () => {
    setTouchHeld(true);
  },
  onTouchEnd: (event: GestureResponderEvent) => {
    if (event.nativeEvent.touches.length === 0) setTouchHeld(false);
  },
  onTouchCancel: () => {
    setTouchHeld(false);
  },
  onPointerDown: (event: PointerEvent) => {
    if (!isFinger(event)) setTouchHeld(true);
  },
  onPointerUp: (event: PointerEvent) => {
    if (!isFinger(event)) setTouchHeld(false);
  },
  onPointerCancel: (event: PointerEvent) => {
    if (!isFinger(event)) setTouchHeld(false);
  },
  onPointerLeave: (event: PointerEvent) => {
    if (!isFinger(event)) setTouchHeld(false);
  },
};

const ScreenFocusContext = createContext(true);

/**
 * Says whether the screen under it is the one in front. A screen renders it with its navigator's
 * focus: on a phone a screen that another one covers stays mounted and keeps its place in the
 * window, so only this tells its gradient surfaces to stop (MO-drift). A scope under one that is
 * not in front is not in front either.
 */
export function ScreenFocusScope(props: { focused: boolean; children: ReactNode }): JSX.Element {
  const around = useContext(ScreenFocusContext);
  return createElement(
    ScreenFocusContext.Provider,
    { value: around && props.focused },
    props.children,
  );
}

/** False under a screen that another screen covers; true in front, and outside any screen. */
export function useScreenFocused(): boolean {
  return useContext(ScreenFocusContext);
}

/**
 * The clock of one layer of a gradient surface: a leg forward from 0 to 1 and a leg back from 1 to
 * 2, each `legMs` long, without end. It runs while `active`, unless reduced motion is on, the app is
 * in the background, a touch is held or two other surfaces hold the places. While it does not run it
 * holds the frame it reached, and under reduced motion it stands at its first frame. The layers of
 * one `surface` count as one of the two.
 */
function useLoopClock(
  active: boolean,
  legMs: number,
  surface: object | undefined,
): SharedValue<number> {
  const reduced = useReducedMotion();
  const clock = useSharedValue(0);
  // A layer that names no surface is one of its own.
  const [own] = useState<object>(() => ({}));
  const counted = surface ?? own;
  const asks = active && !reduced;
  const foreground = useSyncExternalStore(subscribeAppState, appInForeground, foregroundOnServer);
  const held = useSyncExternalStore(subscribeTouch, touchIsHeld, neverOnServer);
  const placed = useSyncExternalStore(subscribePlaces, () => holdsPlace(counted), neverOnServer);
  const runs = asks && placed && foreground && !held;

  useEffect(() => (asks ? askForPlace(counted) : undefined), [asks, counted]);

  useEffect(() => {
    if (!reduced) return;
    cancelAnimation(clock);
    clock.set(0);
  }, [reduced, clock]);

  useEffect(() => {
    if (!runs) return undefined;
    // From the frame it holds: the two legs again, starting where it stands.
    const from = clock.get() % 2;
    clock.set(from);
    clock.set(
      withRepeat(
        withTiming(from + 2, { duration: legMs * 2, easing: Easing.linear, reduceMotion: NEVER }),
        -1,
        false,
        undefined,
        NEVER,
      ),
    );
    return () => {
      cancelAnimation(clock);
    };
  }, [runs, legMs, clock]);

  return clock;
}

/** How far along its leg a loop is, from 0 to 1 and back, eased on easing.drift in each direction. */
function swing(clock: number): number {
  'worklet';
  const phase = clock % 2;
  return DRIFT_EASE(phase <= 1 ? phase : 2 - phase);
}

/**
 * MO-drift. The transform of a gradient layer painted larger than its box (C-GradientSurface): it
 * moves by `travel` (the measured overhang, in points) and back over motion.duration.drift on
 * motion.easing.drift, without end, while `active` is true and the app is in the foreground. It
 * holds its frame while a touch is held (`ambientTouch`). At most two surfaces move at once: a third
 * stays at its first frame until one stops. The layers of one surface pass the same `surface` and
 * count once. Still at its first frame under reduced motion.
 */
export function useDrift(
  active: boolean,
  travel: { x: number; y: number },
  surface?: object,
): AnimatedStyle {
  const clock = useLoopClock(active, motion.duration.drift, surface);
  const { x, y } = travel;
  return useWorkletStyle(() => {
    'worklet';
    const there = swing(clock.get());
    return { transform: [{ translateX: there * x }, { translateY: there * y }] };
  }, [clock, x, y]);
}

/**
 * MO-drift's glow float: a translate by motion.distance.glowFloat and a scale to
 * motion.scale.glowFloat, and back, over motion.duration.glowFloat on motion.easing.drift, without
 * end, on the terms of useDrift. `slow` is the sky glow: motion.duration.glowFloatSlow, played in the
 * other direction, so it starts from the far end. Counted with the drift of the same `surface`
 * towards the two that move. Still at its first frame under reduced motion.
 */
export function useGlowFloat(active: boolean, slow: boolean, surface?: object): AnimatedStyle {
  const clock = useLoopClock(
    active,
    slow ? motion.duration.glowFloatSlow : motion.duration.glowFloat,
    surface,
  );
  const [x, y] = motion.distance.glowFloat;
  const grown = motion.scale.glowFloat - 1;
  return useWorkletStyle(() => {
    'worklet';
    const there = slow ? 1 - swing(clock.get()) : swing(clock.get());
    return {
      transform: [
        { translateX: there * x },
        { translateY: there * y },
        { scale: 1 + there * grown },
      ],
    };
  }, [clock, slow, x, y, grown]);
}

/**
 * MO-ring-fill and MO-meter-fill: a share that runs from 0 to `to` (0 to 1) over
 * motion.duration.ringFill after motion.duration.ringFillDelay (`kind` 'ring'), or over
 * motion.duration.meterFill after motion.duration.meterFillDelay (`kind` 'meter'), on
 * motion.easing.entrance, when `play` turns true. The caller guards it with useOncePerItem. It is
 * `to` at once under reduced motion and while `play` is false, and a `to` that changes after the
 * fill began is set with no second fill.
 */
export function useFill(play: boolean, to: number, kind: 'ring' | 'meter'): SharedValue<number> {
  const reduced = useReducedMotion();
  const fills = play && !reduced;
  const fill = useSharedValue(fills ? 0 : to);
  const filledTo = useRef<number | null>(null);
  const durationMs = kind === 'ring' ? motion.duration.ringFill : motion.duration.meterFill;
  const delayMs = kind === 'ring' ? motion.duration.ringFillDelay : motion.duration.meterFillDelay;

  useEffect(() => {
    if (!fills) {
      filledTo.current = null;
      cancelAnimation(fill);
      fill.set(to);
      return;
    }
    if (filledTo.current === to) return;
    if (filledTo.current !== null) {
      filledTo.current = to;
      cancelAnimation(fill);
      fill.set(to);
      return;
    }
    filledTo.current = to;
    fill.set(0);
    fill.set(
      withDelay(
        delayMs,
        withTiming(to, { duration: durationMs, easing: ENTRANCE, reduceMotion: NEVER }),
        NEVER,
      ),
    );
  }, [fills, to, durationMs, delayMs, fill]);

  return fill;
}

/** The animated props of a ring's arc, as react-native-svg's shapes take them. */
export type AnimatedProps = Partial<{
  strokeDasharray: number;
  strokeDashoffset: number;
  strokeOpacity: number;
}>;

/**
 * Animated props of a ring's arc (react-native-svg): strokeDasharray `circumference`,
 * strokeDashoffset `circumference * (1 - fill)`. The arc is not drawn while the fill is 0, so its
 * round cap leaves no dot.
 */
export function useArcProps(fill: SharedValue<number>, circumference: number): AnimatedProps {
  const updater = (): AnimatedProps => {
    'worklet';
    const share = fill.get();
    return {
      strokeDasharray: circumference,
      strokeDashoffset: circumference * (1 - share),
      strokeOpacity: share > 0 ? 1 : 0,
    };
  };
  return useAnimatedProps(updater, isWorkletFunction(updater) ? undefined : [fill, circumference]);
}

/** Animated style of an amount bar's fill: scaleX `fill` from its left edge. */
export function useBarStyle(fill: SharedValue<number>): AnimatedStyle {
  return useWorkletStyle(() => {
    'worklet';
    return { transformOrigin: 'left center', transform: [{ scaleX: fill.get() }] };
  }, [fill]);
}

/**
 * MO-cut's slides: translateX to `offset` points. 'press': a timed change over
 * motion.duration.press on motion.easing.entrance (a switch's thumb); 'snap': a spring on
 * motion.spring.snap (the segmented control's chosen cell). Nothing plays on mount, and it jumps
 * under reduced motion.
 */
export function useSlide(offset: number, how: 'press' | 'snap'): AnimatedStyle {
  const reduced = useReducedMotion();
  const x = useSharedValue(offset);
  const springs = how === 'snap' && !reduced;

  useEffect(() => {
    if (x.get() === offset) return;
    if (springs) {
      x.set(withSpring(offset, SNAP_SPRING));
    } else {
      cancelAnimation(x);
      x.set(offset);
    }
  }, [offset, springs, x]);

  const sprung = useWorkletStyle(() => {
    'worklet';
    return { transform: [{ translateX: x.get() }] };
  }, [x]);
  if (how === 'snap') return sprung;
  if (reduced) return { transform: [{ translateX: offset }] };
  return {
    transitionProperty: 'transform',
    transitionDuration: motion.duration.press,
    transitionTimingFunction: ENTRANCE_CSS,
    transform: [{ translateX: offset }],
  };
}

/**
 * MO-sheet for C-Dialog: opacity 0 to 1 over motion.duration.fade on easeOut and scale from
 * motion.scale.press to 1 on motion.easing.entrance when `shown` turns true, and the reverse when it
 * turns false. The fade alone under reduced motion.
 */
export function useDialogEnter(shown: boolean): AnimatedStyle {
  const reduced = useReducedMotion();
  if (reduced) {
    return {
      transitionProperty: 'opacity',
      transitionDuration: REDUCED_FADE_MS,
      transitionTimingFunction: EASE_OUT_CSS,
      opacity: shown ? 1 : 0,
    };
  }
  return {
    transitionProperty: ['opacity', 'transform'],
    transitionDuration: motion.duration.fade,
    transitionTimingFunction: [EASE_OUT_CSS, ENTRANCE_CSS],
    opacity: shown ? 1 : 0,
    transform: [{ scale: shown ? 1 : motion.scale.press }],
  };
}

/** The run of a burst shape from the heart to its end, on easeOut. */
const BURST = { duration: motion.duration.burst, easing: EASE_OUT, reduceMotion: NEVER };
/** How far a burst shape goes on each axis: motion.distance.burst along its diagonal. */
const BURST_AXIS = motion.distance.burst * Math.SQRT1_2;
/** How long the large heart stands still between its two fades under reduced motion. */
const HEART_STILL_MS = Math.max(0, motion.duration.heartHold - 2 * REDUCED_FADE_MS);

/**
 * One burst shape on its way: `progress` of the way along the diagonal that `x` and `y` (1 or -1)
 * name, fading out as it goes.
 */
function useBurstShape(progress: SharedValue<number>, x: number, y: number): AnimatedStyle {
  return useWorkletStyle(() => {
    'worklet';
    const done = progress.get();
    const gone = done * BURST_AXIS;
    return { opacity: 1 - done, transform: [{ translateX: x * gone }, { translateY: y * gone }] };
  }, [progress, x, y]);
}

/**
 * MO-like on the action row: the heart lands from motion.scale.like on stamp, and four shapes leave
 * toward its corners, each time playKey changes to a non-null value. The shapes go top left, top
 * right, bottom right, bottom left, fading as they go, and `bursting` is true only while they
 * travel. Under reduced motion there is no burst and the heart fades in.
 */
export function useLikeBurst(playKey: number | null): {
  heart: AnimatedStyle;
  shapes: readonly [AnimatedStyle, AnimatedStyle, AnimatedStyle, AnimatedStyle];
  bursting: boolean;
} {
  const reduced = useReducedMotion();
  const heart = useStamp(playKey, { scale: motion.scale.like });
  const progress = useSharedValue(0);
  const [seenKey, setSeenKey] = useState(playKey);
  // The key whose shapes are on their way; null while none is.
  const [burstKey, setBurstKey] = useState<number | null>(null);
  // Read while rendering, so the shapes are drawn in the frame the like is.
  if (seenKey !== playKey) {
    setSeenKey(playKey);
    setBurstKey(reduced ? null : playKey);
  }

  useEffect(() => {
    if (burstKey === null) return undefined;
    progress.set(0);
    progress.set(withTiming(1, BURST));
    // The shapes are cut at the end of their run.
    const cut = setTimeout(() => {
      setBurstKey((current) => (current === burstKey ? null : current));
    }, motion.duration.burst);
    return () => {
      clearTimeout(cut);
    };
  }, [burstKey, progress]);

  const topLeft = useBurstShape(progress, -1, -1);
  const topRight = useBurstShape(progress, 1, -1);
  const bottomRight = useBurstShape(progress, 1, 1);
  const bottomLeft = useBurstShape(progress, -1, 1);
  return {
    heart,
    shapes: [topLeft, topRight, bottomRight, bottomLeft],
    bursting: burstKey !== null,
  };
}

/** One shape of a celebration: where it goes and how far it turns on the way. */
export type CelebrationPath = {
  /** The share of the way to a side, from -1 (left) to 1 (right). */
  x: number;
  /** The share of the way up, from -1 (all of it) to 1 (as far down). */
  y: number;
  /** The degrees it turns, against the clock below zero. */
  turn: number;
};

/** The run of a celebration's shapes; each reads its place from the one clock, so it is linear. */
const CELEBRATE = {
  duration: motion.duration.celebrate,
  easing: Easing.linear,
  reduceMotion: NEVER,
};
const [CELEBRATE_SIDE, CELEBRATE_RISE, CELEBRATE_FALL] = motion.distance.celebrate;
/** The share of the run after which a shape fades. */
const CELEBRATE_FADES_FROM = 0.6;

/**
 * MO-celebrate: when `shown` turns true the ground and the words fade in, the words land from
 * motion.scale.celebrate on standard, and `clock` runs once from 0 to 1 for the shapes
 * (useCelebrationShape). When it turns false all of it fades out. `moves` is false under reduced
 * motion: no shape is drawn, and the fade in and the fade out are all that is left.
 */
export function useCelebrate(shown: boolean): {
  ground: AnimatedStyle;
  words: AnimatedStyle;
  clock: SharedValue<number>;
  moves: boolean;
} {
  const reduced = useReducedMotion();
  const ground = useFade(shown);
  const clock = useSharedValue(0);
  const scale = useSharedValue<number>(1);
  useEffect(() => {
    if (!shown || reduced) return;
    scale.set(motion.scale.celebrate);
    scale.set(withSpring(1, STANDARD_SPRING));
    clock.set(0);
    clock.set(withTiming(1, CELEBRATE));
  }, [shown, reduced, scale, clock]);
  const words = useWorkletStyle(() => {
    'worklet';
    return { transform: [{ scale: scale.get() }] };
  }, [scale]);
  return { ground, words, clock, moves: !reduced };
}

/**
 * One shape of a celebration on its way: it leaves the middle fast, slows, turns, and falls as it
 * fades. `within` is half the window: no shape goes past it, so none is lost beyond a narrow one.
 */
export function useCelebrationShape(
  clock: SharedValue<number>,
  path: CelebrationPath,
  within: { width: number; height: number },
): AnimatedStyle {
  const { x, y, turn } = path;
  const side = Math.min(CELEBRATE_SIDE, within.width);
  const rise = Math.min(CELEBRATE_RISE, within.height);
  return useWorkletStyle(() => {
    'worklet';
    const run = clock.get();
    const still = 1 - run;
    const out = 1 - still * still * still * still;
    const gone = Math.max(0, run - CELEBRATE_FADES_FROM) / (1 - CELEBRATE_FADES_FROM);
    return {
      opacity: run === 0 ? 0 : 1 - gone,
      transform: [
        { translateX: x * side * out },
        { translateY: y * rise * out + CELEBRATE_FALL * run * run },
        { rotate: `${String(turn * out)}deg` },
      ],
    };
  }, [clock, x, y, turn, side, rise]);
}

/**
 * MO-like's double-tap form: the large heart lands from motion.scale.like on stamp and is cut after
 * motion.duration.heartHold, each time playKey changes to a non-null value. Under reduced motion it
 * fades in, holds and fades out inside the same time.
 */
export function useDoubleTapHeart(playKey: number | null): {
  style: AnimatedStyle;
  visible: boolean;
} {
  const reduced = useReducedMotion();
  const scale = useSharedValue(1);
  const fade = useSharedValue(0);
  const [seenKey, setSeenKey] = useState(playKey);
  // The key whose heart is up; null while none is.
  const [shownKey, setShownKey] = useState<number | null>(null);
  // Read while rendering, so the heart is drawn in the frame of the second tap.
  if (seenKey !== playKey) {
    setSeenKey(playKey);
    setShownKey(playKey);
  }

  useEffect(() => {
    if (shownKey === null) return undefined;
    if (reduced) {
      fade.set(0);
      fade.set(
        withSequence(
          withTiming(1, REDUCED_FADE),
          withDelay(HEART_STILL_MS, withTiming(0, REDUCED_FADE)),
        ),
      );
    } else {
      scale.set(motion.scale.like);
      scale.set(withSpring(1, STAMP_SPRING));
    }
    const cut = setTimeout(() => {
      setShownKey((current) => (current === shownKey ? null : current));
    }, motion.duration.heartHold);
    return () => {
      clearTimeout(cut);
    };
  }, [shownKey, reduced, scale, fade]);

  const style = useWorkletStyle(() => {
    'worklet';
    return reduced ? { opacity: fade.get() } : { transform: [{ scale: scale.get() }] };
  }, [reduced, fade, scale]);
  return { style, visible: shownKey !== null };
}

/** MO-carousel: whether a pager button's jump scrolls with the platform's animation (false under reduced motion). */
export function useCarouselJumpAnimated(): boolean {
  return !useReducedMotion();
}

/** Whether a video may start by itself: never when the system asks for reduced motion (D-177). */
export function useVideoAutoplayAllowed(): boolean {
  return !useReducedMotion();
}

/**
 * C-SwipeRow: a horizontal offset that follows a gesture and settles open or closed on the snap
 * spring (a jump under reduced motion).
 *
 * `offset` is 0 while the row is closed and `-openWidth` while it is open; a gesture writes it on
 * the UI thread. `settle` is a worklet, the same function for the life of the component: it springs
 * `offset` to its end on motion.spring.snap, or sets it there at once under reduced motion, where a
 * slide has no fade to become. A worklet calls it directly; the JS thread calls it through
 * scheduleOnUI.
 */
export function useSwipeReveal(openWidth: number): {
  offset: SharedValue<number>;
  style: AnimatedStyle;
  settle: (open: boolean) => void;
} {
  const reduced = useReducedMotion();
  const offset = useSharedValue(0);
  // The setting and the width as a worklet can read them.
  const still = useSharedValue(reduced);
  const width = useSharedValue(openWidth);

  useEffect(() => {
    still.set(reduced);
  }, [reduced, still]);
  useEffect(() => {
    width.set(openWidth);
  }, [openWidth, width]);

  const settle = useCallback(
    (open: boolean): void => {
      'worklet';
      const to = open ? -width.get() : 0;
      if (still.get()) {
        cancelAnimation(offset);
        offset.set(to);
        return;
      }
      offset.set(withSpring(to, SNAP_SPRING));
    },
    [offset, still, width],
  );

  const style = useWorkletStyle(() => {
    'worklet';
    return { transform: [{ translateX: offset.get() }] };
  }, [offset]);

  return { offset, style, settle };
}

type OnceKind = 'meters' | 'ring' | 'number' | 'done' | 'enter' | 'fill';

// Kept outside any list cell, so an item scrolled away and back does not replay (D-178).
const played = new Map<OnceKind, Set<string>>();

/** True the first time `key` is seen for `kind`; `markPlayed` records it. Never true without a key. */
export function useOncePerItem(
  kind: OnceKind,
  key: string | undefined,
): { shouldPlay: boolean; markPlayed: () => void } {
  const shouldPlay = key !== undefined && played.get(kind)?.has(key) !== true;
  const markPlayed = (): void => {
    if (key === undefined) return;
    const keys = played.get(kind) ?? new Set<string>();
    keys.add(key);
    played.set(kind, keys);
  };
  return { shouldPlay, markPlayed };
}

/** Forgets every item seen and every visit entered: the session ended. */
export function clearOncePerItem(): void {
  for (const keys of played.values()) {
    keys.clear();
  }
  visitsEntered.clear();
}

/** The two values of an overlay flight: how far the flying zone has gone, and the opacity of the rest. */
export type HeroTimeline = { progress: SharedValue<number>; rest: SharedValue<number> };

/** The fade of what does not fly, and of anything a transition fades at its shortest. */
const HERO_FADE = { duration: motion.duration.fade, easing: EASE_OUT, reduceMotion: NEVER };

/**
 * MO-card-to-page, MO-grid-to-post. Forward: progress 0 to 1 over motion.duration[move] on easeOut;
 * rest 1 to 0 over motion.duration.fade from the start. Reverse: progress 1 to 0 over
 * motion.duration[move]; rest 0 to 1 over motion.duration.fade, ending with the move.
 * onLanded(finished) runs on the JS thread when progress ends. The caller has already chosen the
 * form of the navigation, so nothing here shortens itself under reduced motion.
 */
export function playHeroFlight(
  t: HeroTimeline,
  move: 'cardToPage' | 'gridToPost',
  direction: 'forward' | 'reverse',
  onLanded: (finished: boolean) => void,
): void {
  const forward = direction === 'forward';
  const moveMs = motion.duration[move];
  t.progress.set(forward ? 0 : 1);
  t.rest.set(forward ? 1 : 0);
  t.progress.set(
    withTiming(
      forward ? 1 : 0,
      { duration: moveMs, easing: EASE_OUT, reduceMotion: NEVER },
      (finished) => {
        'worklet';
        scheduleOnRN(onLanded, finished === true);
      },
    ),
  );
  t.rest.set(
    forward
      ? withTiming(0, HERO_FADE)
      : withDelay(moveMs - motion.duration.fade, withTiming(1, HERO_FADE), NEVER),
  );
}

/** Stops a running flight and sets its end values at once (MO-card-to-page: interruptible). */
export function landHeroFlight(t: HeroTimeline, direction: 'forward' | 'reverse'): void {
  const forward = direction === 'forward';
  cancelAnimation(t.progress);
  cancelAnimation(t.rest);
  t.progress.set(forward ? 1 : 0);
  t.rest.set(forward ? 0 : 1);
}

/**
 * An opacity as a style. A view given the shared value itself loses its opacity whenever it is drawn
 * again on the web, and is seen whole until the next frame of a run writes it.
 */
export function useOpacityStyle(value: SharedValue<number>): AnimatedStyle {
  return useWorkletStyle(() => {
    'worklet';
    return { opacity: value.get() };
  }, [value]);
}

/** The least wait there is: what waits for it starts with the next frame, whenever that comes. */
const NEXT_FRAME_MS = 1;

/**
 * An opacity run on easeOut over one of the three durations a shared transition uses. A run's clock
 * starts as it is asked for, so what fades in waits for its first frame: a page that takes longer
 * to draw than its fade lasts would else be there at once.
 */
export function playOpacity(
  value: SharedValue<number>,
  to: 0 | 1,
  duration: 'fade' | 'cardToPage' | 'gridToPost',
  onDone?: (finished: boolean) => void,
): void {
  const timing = { duration: motion.duration[duration], easing: EASE_OUT, reduceMotion: NEVER };
  const run =
    onDone === undefined
      ? withTiming(to, timing)
      : withTiming(to, timing, (finished) => {
          'worklet';
          scheduleOnRN(onDone, finished === true);
        });
  value.set(to === 1 ? withDelay(NEXT_FRAME_MS, run, NEVER) : run);
}

/** Cancels any running opacity animation and sets the value at once (a cut). */
export function setOpacityNow(value: SharedValue<number>, to: 0 | 1): void {
  cancelAnimation(value);
  value.set(to);
}
