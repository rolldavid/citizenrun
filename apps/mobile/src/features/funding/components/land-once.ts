import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { AccessibilityInfo } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

/** A view that takes focus from code is no control: it can hold the focus and draws no ring. */
export const LANDING = { tabIndex: -1 } as const;
export const LANDING_STYLE: ViewStyle = { outlineStyle: 'solid', outlineWidth: 0 };

/**
 * Moves focus to `ref`'s view once, the first time `active` is true with the view mounted: where a
 * link into a page asks the reader to land. Focus brings the view into sight where the platform
 * does that, and a screen reader starts from it. A later render, a refetch among them, never moves
 * the reader again.
 */
export function useLandOnce(ref: RefObject<HostInstance | null>, active: boolean): void {
  const landed = useRef(false);
  useEffect(() => {
    const target = ref.current;
    if (!active || landed.current || target === null) return;
    landed.current = true;
    // Neither member is on every platform's implementation, whatever the types say.
    const focusable: { focus?: () => void } = target;
    if (typeof focusable.focus === 'function') focusable.focus();
    const info: Partial<Pick<typeof AccessibilityInfo, 'sendAccessibilityEvent'>> =
      AccessibilityInfo;
    if (typeof info.sendAccessibilityEvent === 'function') {
      info.sendAccessibilityEvent(target, 'focus');
    }
  }, [ref, active]);
}
