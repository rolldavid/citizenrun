import { useCallback, useEffect, useState } from 'react';
import { Keyboard, LayoutAnimation } from 'react-native';
import type { KeyboardEvent, KeyboardMetrics, LayoutChangeEvent } from 'react-native';

/** Moves what the next commit lays out along with the keyboard, where the system says how it moves. */
function moveWithKeyboard({ duration, easing }: KeyboardEvent): void {
  if (duration > 0) {
    LayoutAnimation.configureNext({
      duration,
      update: { duration, type: LayoutAnimation.Types[easing] },
    });
  }
}

/**
 * How much of the foot of a view as tall as the window the on-screen keyboard covers, while `on`:
 * `covered` is 0 with no keyboard, which is always so on the web. `onLayout` goes on that view.
 */
export function useKeyboardCover(on: boolean): {
  covered: number;
  onLayout: (event: LayoutChangeEvent) => void;
} {
  const [height, setHeight] = useState(0);
  const [top, setTop] = useState<number | null>(null);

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
  return { covered: Math.max(0, covered), onLayout };
}
