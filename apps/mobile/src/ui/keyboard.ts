import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, LayoutAnimation } from 'react-native';
import type { KeyboardEvent, KeyboardMetrics, LayoutChangeEvent } from 'react-native';

/** Moves what the next commit lays out along with the keyboard, where the system says how it moves. */
export function moveWithKeyboard({ duration, easing }: KeyboardEvent): void {
  if (duration > 0) {
    LayoutAnimation.configureNext({
      duration,
      update: { duration, type: LayoutAnimation.Types[easing] },
    });
  }
}

/** What a browser says of the part of the page that is in view; a phone's app has no such thing. */
type PageView = {
  width: number;
  height: number;
  offsetTop: number;
  scale: number;
  addEventListener: (type: 'resize' | 'scroll', listener: () => void) => void;
  removeEventListener: (type: 'resize' | 'scroll', listener: () => void) => void;
};

export function pageView(): { view: PageView; page: () => number } | null {
  const host: unknown = globalThis;
  if (typeof host !== 'object' || host === null) return null;
  if (!('visualViewport' in host) || !('innerHeight' in host)) return null;
  const { visualViewport } = host;
  if (typeof visualViewport !== 'object' || visualViewport === null) return null;
  return {
    view: visualViewport as PageView, // the DOM's own type of it
    page: () => (typeof host.innerHeight === 'number' ? host.innerHeight : 0),
  };
}

/**
 * How much of the foot of the page a browser's keyboard covers, while `on`. It is 0 on a page
 * somebody has zoomed into, where less of the page is in view for another reason, and in the app,
 * whose keyboard `useKeyboardCover` hears of itself.
 */
export function useCoveredHeight(on: boolean): number {
  const [covered, setCovered] = useState(0);
  useEffect(() => {
    const found = on ? pageView() : null;
    if (found === null) return undefined;
    const { view, page } = found;
    const measure = (): void => {
      const under = Math.round(page() - view.height - view.offsetTop);
      setCovered(view.scale > 1 ? 0 : Math.max(under, 0));
    };
    measure();
    view.addEventListener('resize', measure);
    view.addEventListener('scroll', measure);
    return () => {
      view.removeEventListener('resize', measure);
      view.removeEventListener('scroll', measure);
    };
  }, [on]);
  return on ? covered : 0;
}

/** A keyboard takes more of a window than this, and the bars a browser hides and shows take less. */
const LEAST_KEYBOARD = 120;
/** One keyboard may leave before the next one comes; one that is away for longer was put away. */
const AWAY_MS = 300;

/** Says when a browser's keyboard is up and when it has gone. Gives back what stops listening. */
function onPageKeyboard(hear: (up: boolean) => void): (() => void) | undefined {
  const found = pageView();
  if (found === null) return undefined;
  const { view, page } = found;
  const now = (): { width: number; height: number } => ({
    width: Math.round(view.width * view.scale),
    height: Math.round(view.height * view.scale),
  });
  let free = now();
  let turned = false;
  const measure = (): void => {
    const { width, height } = now();
    const same = width === free.width;
    turned ||= !same;
    // A phone that is turned keeps its keyboard: the page says how tall the window is without it.
    free = { width, height: Math.max(same ? free.height : 0, height, turned ? page() : 0) };
    hear(height < free.height - LEAST_KEYBOARD);
  };
  view.addEventListener('resize', measure);
  return () => {
    view.removeEventListener('resize', measure);
  };
}

/**
 * Whether an on-screen keyboard is up, the phone's or a browser's. A browser says nothing of its
 * keyboard: it is what stands between the page and the part of it in view. A window that is made
 * smaller changes both alike, and a page somebody has zoomed into shows less for another reason. An
 * iPhone says when its keyboard begins to leave, and from then on it is no longer up.
 */
export function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const subscriptions = [
      Keyboard.addListener('keyboardDidShow', () => {
        setOpen(true);
      }),
      Keyboard.addListener('keyboardWillHide', () => {
        setOpen(false);
      }),
      Keyboard.addListener('keyboardDidHide', () => {
        setOpen(false);
      }),
    ];
    const found = pageView();
    const measure = (): void => {
      if (found === null) return;
      setOpen(found.view.scale <= 1 && found.page() - found.view.height > LEAST_KEYBOARD);
    };
    measure();
    found?.view.addEventListener('resize', measure);
    return () => {
      for (const subscription of subscriptions) subscription.remove();
      found?.view.removeEventListener('resize', measure);
    };
  }, []);
  return open;
}

/**
 * Calls `onAway` when the keyboard that came up while `on` is put away by the phone's own key. The
 * field may keep the focus then: Android's back key takes the keyboard and nothing else.
 */
export function useKeyboardPutAway(on: boolean, onAway: () => void): void {
  const away = useRef(onAway);
  useEffect(() => {
    away.current = onAway;
  }, [onAway]);
  useEffect(() => {
    if (!on) return undefined;
    // One that is on its way out as this begins belongs to what was typed in before.
    let was = false;
    let leaving: ReturnType<typeof setTimeout> | undefined;
    const hear = (up: boolean): void => {
      if (up) {
        clearTimeout(leaving);
      } else if (was) {
        leaving = setTimeout(() => {
          away.current();
        }, AWAY_MS);
      }
      was = up;
    };
    const subscriptions = [
      Keyboard.addListener('keyboardDidShow', () => {
        hear(true);
      }),
      Keyboard.addListener('keyboardDidHide', () => {
        hear(false);
      }),
    ];
    const stop = onPageKeyboard(hear);
    return () => {
      clearTimeout(leaving);
      for (const subscription of subscriptions) subscription.remove();
      stop?.();
    };
  }, [on]);
}

/**
 * How much of the foot of a view as tall as the window the on-screen keyboard covers, while `on`:
 * `covered` is 0 with no keyboard. `onLayout` goes on that view.
 */
export function useKeyboardCover(on: boolean): {
  covered: number;
  onLayout: (event: LayoutChangeEvent) => void;
} {
  const [height, setHeight] = useState(0);
  const [top, setTop] = useState<number | null>(null);
  const inBrowser = useCoveredHeight(on);

  useEffect(() => {
    if (!on) return undefined;
    // An iPhone that cross-fades its keyboard gives no place for it, and its height alone.
    const stand = ({ screenY, height: tall }: KeyboardMetrics): void => {
      setTop(screenY > 0 ? screenY : -tall);
    };
    const show = (event: KeyboardEvent): void => {
      moveWithKeyboard(event);
      stand(event.endCoordinates);
    };
    const hide = (event: KeyboardEvent): void => {
      moveWithKeyboard(event);
      setTop(null);
    };
    // A phone sends the first pair, or the second alone.
    const subscriptions = [
      Keyboard.addListener('keyboardWillShow', show),
      Keyboard.addListener('keyboardWillHide', hide),
      Keyboard.addListener('keyboardDidShow', show),
      Keyboard.addListener('keyboardDidHide', hide),
    ];
    // The keyboard of what was under the view may still be up.
    const up = Keyboard.isVisible() ? Keyboard.metrics() : undefined;
    if (up !== undefined && up !== null) stand(up);
    return () => {
      for (const subscription of subscriptions) subscription.remove();
      setTop(null);
    };
  }, [on]);

  const onLayout = useCallback((event: LayoutChangeEvent): void => {
    setHeight(event.nativeEvent.layout.height);
  }, []);
  const covered = top === null || height === 0 ? 0 : top > 0 ? height - top : -top;
  return { covered: Math.max(0, covered, inBrowser), onLayout };
}
