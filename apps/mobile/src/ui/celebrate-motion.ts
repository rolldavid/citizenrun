// The motion of the Run celebration (MO-celebrate). It has a file of its own, so that its code loads
// with the celebration and not with every page.
import { useEffect } from 'react';
import { useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import type { SharedValue } from 'react-native-reanimated';

import {
  LINEAR,
  NEVER,
  STANDARD_SPRING,
  motion,
  useFade,
  useReducedMotion,
  useWorkletStyle,
} from './motion';
import type { AnimatedStyle } from './motion';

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
  easing: LINEAR,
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
