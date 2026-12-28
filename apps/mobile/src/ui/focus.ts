import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { AccessibilityInfo } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import { isFirstScreen } from './first-screen';
import { useBreakpoint } from './shells/use-breakpoint';
import type { Theme } from './theme';
import { rule } from './tokens';

/** The focus ring (DS-focus): an outline in focusRing, outside the control, following its radius. */
export function focusRingStyle(theme: Theme, radius: number): ViewStyle {
  return {
    outlineStyle: 'solid',
    outlineWidth: rule.focus,
    outlineColor: theme.color.focusRing,
    outlineOffset: rule.focusGap,
    borderRadius: radius,
  };
}

/** Matches the element that holds a focus the keyboard gave it (head.FocusSource). */
export const KEYBOARD_FOCUS = 'html:not([data-focus=pointer]) :focus-visible';

/** An element that can say whether a selector matches it: the web's can, a phone's view cannot. */
type Matcher = { matches: (selector: string) => boolean };

function isMatcher(element: unknown): element is Matcher {
  return (
    typeof element === 'object' &&
    element !== null &&
    'matches' in element &&
    typeof element.matches === 'function'
  );
}

/**
 * True when the focus is one a keyboard brought. The browser marks that focus and no other: a
 * press brings focus without the mark, and so does an overlay that hands focus back to its control
 * as it closes after a press or a touch. Where the element cannot say, focus is the keyboard's: a
 * phone moves focus for nothing else.
 */
export function isKeyboardFocus(focused: unknown): boolean {
  if (!isMatcher(focused)) {
    return true;
  }
  try {
    return focused.matches(KEYBOARD_FOCUS);
  } catch {
    // A browser that does not know the selector: every focus counts, as before the mark existed.
    return true;
  }
}

/**
 * A field that has the focus (DS-focus): its own outline in the brand color, a little stronger, and
 * nothing outside it. It lies over the field's border, so nothing moves as the focus comes and goes.
 * It shows for every focus, since a field is typed in whoever put the focus there. A field that has
 * something wrong keeps the color that says so.
 */
export function fieldFocusStyle(theme: Theme, radius: number, wrong = false): ViewStyle {
  const width = wrong ? rule.focus : rule.fieldState;
  return {
    outlineStyle: 'solid',
    outlineWidth: width,
    outlineColor: wrong ? theme.color.danger : theme.color.brandText,
    outlineOffset: -width,
    borderRadius: radius,
  };
}

/** The window's width a screen was last drawn at; null before it is drawn once. */
type DrawnWidth = RefObject<number | null>;

/** What a screen gives the headings under it, for `useFocusOnMount`. */
export const DrawnWidthContext = createContext<DrawnWidth | null>(null);

/** The width the screen was last drawn at: the one kept by what stands round it, or its own. */
export function useDrawnWidth(): DrawnWidth {
  const around = useContext(DrawnWidthContext);
  const { width } = useBreakpoint();
  const own = useRef<number | null>(null);
  // After the effects of all that is under the screen: until then it reads the width before.
  useEffect(() => {
    own.current = width;
  }, [width]);
  return around ?? own;
}

/**
 * Moves focus to `ref`'s view once, after mount: a screen's level 1 heading after a route change, so a
 * screen reader announces the screen. The first screen of a page load is no route change: it leaves
 * the focus where the document starts it, so the first Tab reaches the skip link. Nor is a window that
 * changed its width: a heading that is drawn anew for it leaves the focus in the field or the dialog
 * that has it.
 */
export function useFocusOnMount(ref: RefObject<HostInstance | null>): void {
  const drawn = useContext(DrawnWidthContext);
  const { width } = useBreakpoint();
  const [mountedAt] = useState(width);
  useEffect(() => {
    const target = ref.current;
    if (target === null) return;
    if (isFirstScreen(target)) return;
    const before = drawn?.current ?? null;
    if (before !== null && before !== mountedAt) return;
    focusTarget(target);
  }, [ref, drawn, mountedAt]);
}

/**
 * For a screen whose own control takes the focus as it opens: its heading stays where it is and still
 * counts as the page load's first, so the heading of the next step is announced.
 */
export function useCountedHeading(ref: RefObject<HostInstance | null>): void {
  useEffect(() => {
    if (ref.current !== null) isFirstScreen(ref.current);
  }, [ref]);
}

/** Move keyboard and assistive focus together when navigating within a screen. */
export function focusTarget(target: HostInstance): void {
  // Neither member is on every platform's implementation, whatever the types say.
  const focusable: { focus?: () => void } = target;
  if (typeof focusable.focus === 'function') focusable.focus();
  const info: Partial<Pick<typeof AccessibilityInfo, 'sendAccessibilityEvent'>> = AccessibilityInfo;
  if (typeof info.sendAccessibilityEvent === 'function') {
    info.sendAccessibilityEvent(target, 'focus');
  }
}
