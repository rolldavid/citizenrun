import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import type { ViewInstance } from 'react-native';

/**
 * While `on`, a pointer that presses something inside the view leaves the focus where it is, so the
 * keyboard of the text being typed stays up while its font is chosen. Only a browser moves the focus
 * on a press, and only its element has the method.
 */
export function useKeepsFocus(on: boolean): RefObject<ViewInstance | null> {
  const view = useRef<ViewInstance>(null);
  useEffect(() => {
    const host: unknown = view.current;
    if (!on || typeof host !== 'object' || host === null || !('addEventListener' in host)) {
      return undefined;
    }
    const element = host as HTMLElement; // only a browser's element has the method
    const keep = (event: Event): void => {
      event.preventDefault();
    };
    element.addEventListener('mousedown', keep);
    return () => {
      element.removeEventListener('mousedown', keep);
    };
  }, [on]);
  return view;
}
