import { useLayoutEffect, useState } from 'react';
import type { ViewStyle } from 'react-native';

import { KEYBOARD_FOCUS, focusRingStyle } from '@/ui/focus';
import type { Theme } from '@/ui/theme';
import { radius, rule } from '@/ui/tokens';

import { isElement } from './focus-rest';

/** The ring fills the box that clips it, so it is drawn inside its edge with the ring's gap. */
const RING_INSET = -(rule.focus + rule.focusGap);

/** The focus ring of a scroll area (DS-focus), or null while it shows none. */
export function scrollAreaRing(theme: Theme, focused: boolean): ViewStyle | null {
  return focused ? { ...focusRingStyle(theme, radius.small), outlineOffset: RING_INSET } : null;
}

/** What the web's scroll element has, and a phone's scroll view has not. */
type FocusHost = {
  setAttribute: (name: string, value: string) => void;
  removeAttribute: (name: string) => void;
  matches: (selector: string) => boolean;
  addEventListener: (type: 'focus' | 'blur', listener: () => void) => void;
  removeEventListener: (type: 'focus' | 'blur', listener: () => void) => void;
};

function isFocusHost(host: unknown): host is FocusHost {
  return (
    typeof host === 'object' &&
    host !== null &&
    'setAttribute' in host &&
    typeof host.setAttribute === 'function' &&
    'addEventListener' in host &&
    typeof host.addEventListener === 'function' &&
    'removeEventListener' in host &&
    typeof host.removeEventListener === 'function'
  );
}

/**
 * True for a scroll element the page has measured and that shows all it holds: there is nothing to
 * scroll. It scrolls up and down only. One that is not measured yet has no height, and is taken to
 * scroll.
 */
function holdsAll(host: HTMLElement): boolean {
  return host.clientHeight > 0 && host.scrollHeight <= host.clientHeight + 1;
}

/**
 * The keyboard reaches a scroll area on the web as it reaches any scrolling region: the element is a
 * Tab stop, a named group, whose arrow and page keys scroll it. One that shows all it holds has
 * nothing to scroll, and is no stop. With a null `label` the browser alone decides whether the
 * element is a stop. A phone's scroll view has no attributes and is left as it is.
 *
 * True while the element has a focus the keyboard gave it. A press of the pointer gives an area the
 * focus as well, and the browser would show a ring for it at the next key: whoever pressed the page
 * did not choose the area, so it shows none.
 */
export function useScrollAreaFocus(
  nodeOf: () => unknown,
  drawn: boolean,
  label: string | null,
): boolean {
  const [focused, setFocused] = useState(false);
  useLayoutEffect(() => {
    if (!drawn) return undefined;
    const host = nodeOf();
    if (!isFocusHost(host)) return undefined;
    const mark = (): void => {
      if (label === null) return;
      if (isElement(host) && holdsAll(host)) {
        host.removeAttribute('tabindex');
        host.removeAttribute('role');
        host.removeAttribute('aria-label');
        return;
      }
      host.setAttribute('tabindex', '0');
      host.setAttribute('role', 'group');
      host.setAttribute('aria-label', label);
    };
    mark();
    // What it holds arrives and grows after it is drawn, and its box follows its window.
    const sizes =
      label !== null && isElement(host) && typeof ResizeObserver === 'function'
        ? new ResizeObserver(mark)
        : null;
    if (sizes !== null && isElement(host)) {
      sizes.observe(host);
      if (host.firstElementChild !== null) sizes.observe(host.firstElementChild);
    }
    const focus = (): void => {
      setFocused(host.matches(KEYBOARD_FOCUS));
    };
    const blur = (): void => {
      setFocused(false);
    };
    host.addEventListener('focus', focus);
    host.addEventListener('blur', blur);
    return () => {
      sizes?.disconnect();
      host.removeEventListener('focus', focus);
      host.removeEventListener('blur', blur);
      setFocused(false);
    };
  }, [nodeOf, drawn, label]);
  return focused;
}
