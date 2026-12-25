import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { AccessibilityInfo } from 'react-native';
import type { FocusEvent, HostInstance, ScrollViewInstance } from 'react-native';

/** How long a page that has just opened keeps its place, counted from its first focus, in milliseconds. */
const HOLD_MS = 1000;
/** The longest it waits for that first focus, which a slow start gives long after the page is drawn. */
const WAIT_MS = 5000;
/**
 * How long a control keeps the focus before a person moves it on. No key says so: React Native tells
 * of no Tab on Android. The system's own moves were measured at 250 or less apart, as a page opened.
 */
const REST_MS = 500;

/** Scrolls `area` just far enough to show all of `control`, and not at all when it is in view. */
function reveal(control: HostInstance, area: ScrollViewInstance): void {
  const inner = area.getInnerViewRef();
  const outer = area.getNativeScrollRef();
  if (inner === null || outer === null) return;
  outer.measureInWindow((_x, top, _width, height) => {
    inner.measureInWindow((_innerX, start) => {
      control.measureInWindow((_controlX, y, _controlWidth, tall) => {
        const over = Math.min(0, y - top);
        const under = Math.max(0, y + tall - (top + height));
        if (tall > 0 && over + under !== 0) {
          area.scrollTo({ y: top - start + (over === 0 ? under : over), animated: false });
        }
      });
    });
  });
}

/**
 * Whether the scroll area of a page follows the focus: not while the page opens. After a hardware
 * key, Android gives the focus to a control of a new page by itself, moves it as the page's controls
 * arrive and scrolls to each, so the page would open part way down. The hold ends one second after
 * the first focus, or on its own where none comes, and then shows the control a person has moved to
 * meanwhile. There is none with a screen reader on, which scrolls by the same means.
 */
export function useFollowsFocus(area: RefObject<ScrollViewInstance | null>): {
  follows: boolean;
  onFocus: (event: FocusEvent) => void;
} {
  const [follows, setFollows] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const last = useRef<{ control: HostInstance; at: number } | null>(null);
  const moved = useRef<HostInstance | null>(null);
  const held = useRef(true);

  const release = useCallback((): void => {
    if (!held.current) return;
    held.current = false;
    clearTimeout(timer.current);
    setFollows(true);
    if (moved.current !== null && area.current !== null) reveal(moved.current, area.current);
  }, [area]);

  useEffect(() => {
    timer.current = setTimeout(release, WAIT_MS);
    const heard = AccessibilityInfo.addEventListener('screenReaderChanged', (on) => {
      if (on) release();
    });
    void AccessibilityInfo.isScreenReaderEnabled().then((on) => {
      if (on) release();
    });
    return () => {
      clearTimeout(timer.current);
      heard.remove();
    };
  }, [release]);

  const onFocus = useCallback(
    (event: FocusEvent): void => {
      if (!held.current) return;
      const control = event.target;
      const before = last.current;
      if (control === undefined || typeof control === 'number') return;
      if (control === before?.control) return;
      const at = Date.now();
      last.current = { control, at };
      if (before === null) {
        clearTimeout(timer.current);
        timer.current = setTimeout(release, HOLD_MS);
        return;
      }
      // One that has gone was left by the system. After a person's first move, each next one is theirs.
      const byPerson = moved.current !== null || at - before.at >= REST_MS;
      moved.current = before.control.isConnected && byPerson ? control : null;
    },
    [release],
  );
  return { follows, onFocus };
}
