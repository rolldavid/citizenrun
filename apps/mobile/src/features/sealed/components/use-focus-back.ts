import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import type { ViewInstance } from 'react-native';

/**
 * Gives a button the focus back once it has waited: while it is busy it cannot hold it. Nothing
 * takes the focus before the first press.
 */
export function useFocusBack(isBusy: boolean): RefObject<ViewInstance | null> {
  const button = useRef<ViewInstance>(null);
  const waited = useRef(false);
  useEffect(() => {
    if (isBusy) {
      waited.current = true;
      return undefined;
    }
    if (!waited.current) return undefined;
    waited.current = false;
    const frame = requestAnimationFrame(() => {
      // Not on every platform's view, whatever the type says.
      const target: { focus?: () => void } | null = button.current;
      if (typeof target?.focus === 'function') target.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [isBusy]);
  return button;
}
