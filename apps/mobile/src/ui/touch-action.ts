import { useState } from 'react';
import type { ViewInstance } from 'react-native';

import { isElement } from './components/focus-rest';

/**
 * The options of a gesture, with what a browser may still do by itself with a finger on its view.
 * A detector takes the same `touchAction`, but react-native-gesture-handler 3.3.0 sends the options
 * again after a render and drops the detector's word with them: the view then stops the page from
 * scrolling under the finger. Named here as well, it stays. A phone's gestures do not read it.
 */
export function useTouchAction<Options extends object>(
  touchAction: 'none' | 'pan-x' | 'pan-y' | 'manipulation',
  options: Options,
): Options {
  return { ...options, touchAction };
}

/** The ref of a view, and what says whether a finger on it holds something. */
export type HeldTouch = readonly [
  view: (root: ViewInstance | null) => () => void,
  hold: (held: boolean) => void,
];

/**
 * For a view whose finger scrolls the page until it has rested, and carries something from then on:
 * a browser settles what a finger may do as it touches, so the scroll is refused move by move while
 * something is held. A phone's view stands in no page, and nothing here does a thing for it.
 */
export function useHeldTouch(): HeldTouch {
  const [held] = useState<HeldTouch>(() => {
    let holding = false;
    const refuse = (event: TouchEvent): void => {
      if (holding && event.cancelable) event.preventDefault();
    };
    return [
      (root) => {
        const host: unknown = root;
        if (!isElement(host)) return () => undefined;
        host.addEventListener('touchmove', refuse, { passive: false });
        return () => {
          host.removeEventListener('touchmove', refuse);
        };
      },
      (next) => {
        holding = next;
      },
    ];
  });
  return held;
}
