import { useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';
import type { ScrollViewInstance } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';

import type { Route } from '../scene/layout';
import type { PlaceId } from '../scene/story';
import type { LandingStepId } from '../view-models/landing.types';

/** By place of the story: the step it shows. The hero and the end are none. */
const STEP_AT: Readonly<Record<PlaceId, LandingStepId | 'start' | 'end'>> = {
  0: 'start',
  1: 'explore',
  2: 'offices',
  3: 'offices',
  4: 'campaigns',
  5: 'chats',
  6: 'activity',
  7: 'end',
};
/** In the still page a step is the reader's while it starts above this share of the window. */
const READ_FROM = 0.4;

type Known = { route: Route | null; height: number; width: number };

/**
 * Keeps the reader at the step they were at when the window changes or the page changes its form: a
 * phone that is turned, a window that is pulled, the scene that comes after the words.
 */
export function useKeptStep({
  scroll,
  offset,
  steps,
  route,
  height,
  width,
}: {
  scroll: RefObject<ScrollViewInstance | null>;
  offset: SharedValue<number>;
  steps: readonly LandingStepId[];
} & Known): { onSteps: (top: number) => void; onStep: (id: LandingStepId, top: number) => void } {
  const known = useRef<Known>({ route, height, width });
  const tops = useRef<{ all: number; of: Partial<Record<LandingStepId, number>> }>({
    all: 0,
    of: {},
  });
  const waiting = useRef<LandingStepId | null>(null);

  const go = (top: number): void => {
    offset.set(top);
    scroll.current?.scrollTo({ y: top, animated: false });
  };

  useLayoutEffect(() => {
    const before = known.current;
    known.current = { route, height, width };
    if (before.route === route && before.height === height && before.width === width) return;
    const at = offset.get();
    if (at <= 0) return;
    const readsIn = (): LandingStepId | 'start' | 'end' => {
      if (before.route !== null) {
        const index = before.route.edges.filter((edge) => at / before.height > edge).length;
        return STEP_AT[before.route.places[index] ?? 0];
      }
      const line = at + before.height * READ_FROM - tops.current.all;
      return steps.findLast((id) => (tops.current.of[id] ?? Infinity) <= line) ?? 'start';
    };
    if (before.route !== null && route !== null && before.route.length === route.length) {
      go((at / before.height) * height);
      return;
    }
    const step = readsIn();
    if (route === null) {
      // Where the steps stand is known once they are laid out again.
      waiting.current = step === 'start' || step === 'end' ? null : step;
      return;
    }
    const place = route.places.findIndex((id) => STEP_AT[id] === step);
    go((route.stops[Math.max(0, place)] ?? 0) * height);
  });

  const settle = (): void => {
    const id = waiting.current;
    const top = id === null ? undefined : tops.current.of[id];
    if (top === undefined) return;
    waiting.current = null;
    go(tops.current.all + top);
  };
  return {
    onSteps: (top) => {
      tops.current.all = top;
    },
    onStep: (id, top) => {
      tops.current.of[id] = top;
      if (waiting.current === id) settle();
    },
  };
}
