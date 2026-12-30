import { useEffect, useState } from 'react';
import { Keyboard } from 'react-native';
import type { KeyboardEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { moveWithKeyboard, pageView, useCoveredHeight } from './keyboard';

/** Puts a page a browser has moved up for its keyboard back in its place. */
function holdPage(): (() => void) | undefined {
  const view = pageView()?.view;
  const host: unknown = globalThis;
  if (view === undefined || typeof host !== 'object' || host === null) return undefined;
  if (!('scrollTo' in host) || typeof host.scrollTo !== 'function') return undefined;
  const { scrollTo } = host;
  const hold = (): void => {
    // A page somebody has zoomed into is theirs to move.
    if (view.offsetTop > 0 && view.scale <= 1) Reflect.apply(scrollTo, host, [0, 0]);
  };
  hold();
  view.addEventListener('resize', hold);
  view.addEventListener('scroll', hold);
  return () => {
    view.removeEventListener('resize', hold);
    view.removeEventListener('scroll', hold);
  };
}

/**
 * The room a bar at the foot of a screen leaves under itself, each edge counted once: the safe area
 * while no keyboard is up, and nothing of it while one is, since a keyboard lies over it. In the app
 * the screen makes the keyboard's own room. A browser makes none and moves the whole page up
 * instead, so there, while `typing`, the page is held in its place and the room is the keyboard's.
 */
export function useBottomRoom(typing: boolean): number {
  const { bottom } = useSafeAreaInsets();
  const inBrowser = useCoveredHeight(typing);
  const [height, setHeight] = useState(() =>
    Keyboard.isVisible() ? (Keyboard.metrics()?.height ?? 0) : 0,
  );

  useEffect(() => (typing ? holdPage() : undefined), [typing]);

  useEffect(() => {
    const show = (event: KeyboardEvent): void => {
      moveWithKeyboard(event);
      setHeight(event.endCoordinates.height);
    };
    const hide = (event: KeyboardEvent): void => {
      moveWithKeyboard(event);
      setHeight(0);
    };
    const subscriptions = [
      Keyboard.addListener('keyboardWillShow', show),
      Keyboard.addListener('keyboardWillHide', hide),
      Keyboard.addListener('keyboardDidShow', show),
      Keyboard.addListener('keyboardDidHide', hide),
    ];
    return () => {
      for (const subscription of subscriptions) subscription.remove();
    };
  }, []);

  if (inBrowser > bottom) return inBrowser;
  return height > bottom ? 0 : bottom;
}
