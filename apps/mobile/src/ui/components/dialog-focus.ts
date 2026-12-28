import { usePathname } from 'expo-router';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { ViewInstance } from 'react-native';

import { noteLayer } from '@/lib/opener';

import { inReach, isElement, isLost, restFocus } from './focus-rest';

// How the keyboard's focus stays inside a dialog's frame on the web (DS-focus). The modal under the
// frame keeps the focus in its window, and takes for "the first" and "the last" any element a
// script can focus: the scrim behind the frame, which the keyboard never reaches, and an option of
// a group that is one Tab stop. Here Tab wraps between the window's own Tab stops, and the scrim
// hands on a focus it is given. A phone's view stands in no page: for one, nothing here does a thing.

/** What may be a Tab stop: a control of the page, or a view the app made one. */
const CANDIDATES = 'a[href], button, input, select, textarea, [tabindex]';

/** True for a box that scrolls what it holds: a browser lets the keyboard stop on one. */
function scrolls(element: HTMLElement): boolean {
  if (element.scrollHeight <= element.clientHeight && element.scrollWidth <= element.clientWidth) {
    return false;
  }
  const style = element.ownerDocument.defaultView?.getComputedStyle(element);
  if (style === undefined) {
    return false;
  }
  return [style.overflowX, style.overflowY].some((each) => each === 'auto' || each === 'scroll');
}

/**
 * The Tab stops inside `box`, in the order of the page: every control the keyboard reaches by Tab,
 * and a scrolling box with no control inside it, which a browser makes a stop of its own.
 */
export function tabStopsOf(box: HTMLElement): HTMLElement[] {
  const controls = [...box.querySelectorAll<HTMLElement>(CANDIDATES)].filter(
    (element) =>
      element.tabIndex >= 0 &&
      !element.hasAttribute('disabled') &&
      element.getAttribute('aria-disabled') !== 'true' &&
      inReach(element),
  );
  const boxes = [...box.querySelectorAll<HTMLElement>('*')].filter(
    (element) =>
      !controls.includes(element) &&
      scrolls(element) &&
      !controls.some((control) => element.contains(control)) &&
      inReach(element),
  );
  if (boxes.length === 0) {
    return controls;
  }
  // In the order of the page: a box before the control that follows it.
  return [...controls, ...boxes].sort((one, other) =>
    (one.compareDocumentPosition(other) & one.DOCUMENT_POSITION_FOLLOWING) === 0 ? 1 : -1,
  );
}

/** Moves the focus to the first of `stops` that takes it; false when none does. */
function focusFirstOf(page: Document, stops: readonly HTMLElement[]): boolean {
  for (const stop of stops) {
    stop.focus();
    if (page.activeElement === stop) {
      return true;
    }
  }
  return false;
}

/**
 * Moves the focus to the frame itself: what a dialog with no control has to hold it. What the
 * dialog holds may arrive after it opens; the focus then goes on to the first Tab stop, where the
 * focus of a dialog starts.
 */
function focusFrame(page: Document, frame: HTMLElement): boolean {
  // The frame is no Tab stop, and takes the focus from a script only, for as long as it keeps it:
  // the modal gives a focus it wraps to the first element that can hold one.
  if (!frame.hasAttribute('tabindex')) {
    frame.setAttribute('tabindex', '-1');
    const arrivals =
      typeof MutationObserver === 'function'
        ? new MutationObserver(() => {
            if (page.activeElement === frame) {
              focusFirstOf(page, tabStopsOf(frame));
            }
          })
        : null;
    arrivals?.observe(frame, { childList: true, subtree: true });
    frame.addEventListener(
      'blur',
      () => {
        arrivals?.disconnect();
        frame.removeAttribute('tabindex');
      },
      { once: true },
    );
  }
  frame.focus();
  return page.activeElement === frame;
}

/**
 * What Tab does at the ends of the window of a dialog: `root` fills the window, and `frame` is the
 * dialog in it. True when the focus was moved here, so the page must not move it again: from the
 * last stop to the first, from the first stop (or from the frame itself) back to the last, and
 * from the scrim into the frame. Between two stops the page moves the focus, and this says false.
 * The stops are the window's: a toast over the dialog keeps its action in the order.
 */
export function wrapTab(root: HTMLElement, frame: HTMLElement, backwards: boolean): boolean {
  const page = frame.ownerDocument;
  const active = page.activeElement;
  // A layer opened from inside the dialog stands in a window of its own, and keeps its own focus.
  if (!isElement(active) || !root.contains(active)) {
    return false;
  }
  const stops = tabStopsOf(root);
  if (stops.length === 0) {
    return focusFrame(page, frame);
  }
  const at = stops.indexOf(active);
  // On no stop and outside the frame: the scrim, which a script gave the focus.
  const astray = at === -1 && !frame.contains(active);
  if (backwards) {
    return at === 0 || astray || active === frame
      ? focusFirstOf(page, [...stops].reverse())
      : false;
  }
  return at === stops.length - 1 || astray ? focusFirstOf(page, stops) : false;
}

/**
 * Hands on a focus the scrim was given: to the frame's last Tab stop, where the modal meant to
 * wrap to, or to the frame itself when it holds no control yet.
 */
export function passFocusIntoFrame(frame: HTMLElement): void {
  const page = frame.ownerDocument;
  if (frame.contains(page.activeElement)) {
    return;
  }
  if (!focusFirstOf(page, tabStopsOf(frame).reverse())) {
    focusFrame(page, frame);
  }
}

/** Gives the focus to the frame's first Tab stop, or to the frame itself when it holds no control. */
function passFocusToStart(frame: HTMLElement): void {
  const page = frame.ownerDocument;
  if (!focusFirstOf(page, tabStopsOf(frame))) {
    focusFrame(page, frame);
  }
}

/** The dialog in the window `host` fills: its first view. */
function frameIn(host: HTMLElement): HTMLElement | null {
  const frame = host.firstElementChild;
  return isElement(frame) ? frame : null;
}

/**
 * Listens for Tab in the window `host` fills, and gives back what stops listening. The page hears
 * the key on the way up from the control, before anything that keeps keys to itself: a text field
 * lets no key press past it to the views round it.
 */
function keepTabInWindow(host: HTMLElement): () => void {
  const onKey = (event: KeyboardEvent): void => {
    if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }
    const frame = frameIn(host);
    if (frame !== null && wrapTab(host, frame, event.shiftKey)) {
      event.preventDefault();
    }
  };
  host.addEventListener('keydown', onKey);
  return () => {
    host.removeEventListener('keydown', onKey);
  };
}

/**
 * A pointer that presses the scrim, the view after the frame, leaves the focus where it is: a dialog
 * that stays after all, as one that asks first does, is as it was. Gives back what stops listening.
 */
function keepFocusOnScrimPress(host: HTMLElement): () => void {
  const onDown = (event: MouseEvent): void => {
    const scrim = frameIn(host)?.nextElementSibling;
    if (isElement(scrim) && isElement(event.target) && scrim.contains(event.target)) {
      event.preventDefault();
    }
  };
  host.addEventListener('mousedown', onDown);
  return () => {
    host.removeEventListener('mousedown', onDown);
  };
}

/**
 * Takes the focus the modal keeps on its own box round the window, which it does when nothing in the
 * window can hold one: that box has no name and shows no ring, so the frame has the focus instead.
 * Gives back what stops listening.
 */
function takeFocusFromModal(host: HTMLElement): () => void {
  const page = host.ownerDocument;
  const pass = (): void => {
    const active = page.activeElement;
    const frame = frameIn(host);
    if (
      frame !== null &&
      isElement(active) &&
      active !== page.body &&
      active !== host &&
      active.contains(host)
    ) {
      passFocusIntoFrame(frame);
    }
  };
  // After the modal has finished placing the focus: it reads where the focus is as it goes.
  const onFocus = (): void => {
    queueMicrotask(pass);
  };
  page.addEventListener('focusin', onFocus);
  return () => {
    page.removeEventListener('focusin', onFocus);
  };
}

/**
 * Keeps the focus in the window `host` fills when what held it leaves with the content it stood in,
 * as a loading block's control does when the content arrives: a page then drops the focus on
 * itself. It goes to the first Tab stop, where the focus of a dialog starts, before the page is
 * drawn again, unless the new content took it as it came. A focus the person has put elsewhere stays
 * there. Gives back what stops watching.
 */
function keepFocusThroughArrivals(host: HTMLElement): () => void {
  if (typeof MutationObserver !== 'function') {
    return () => undefined;
  }
  const page = host.ownerDocument;
  let holder: Element | null = host.contains(page.activeElement) ? page.activeElement : null;
  const onFocus = ({ target }: FocusEvent): void => {
    holder = isElement(target) ? target : null;
  };
  const arrivals = new MutationObserver(() => {
    if (holder === null || holder.isConnected || !isLost(page)) {
      return;
    }
    const frame = frameIn(host);
    if (frame !== null && inReach(frame)) {
      passFocusToStart(frame);
    }
  });
  arrivals.observe(host, { childList: true, subtree: true });
  host.addEventListener('focusin', onFocus);
  return () => {
    arrivals.disconnect();
    host.removeEventListener('focusin', onFocus);
  };
}

/**
 * What keeps the focus of one dialog: the ref of the view that fills the modal's window, whose
 * first view is the frame, and what the scrim does with a focus, which it never keeps.
 */
export type DialogFocus = readonly [
  holdWindow: (root: ViewInstance | null) => () => void,
  onScrimFocus: (focused: boolean) => void,
];

/**
 * Keeps the keyboard's focus in the frame of a dialog or a sheet, for the life of its window. A
 * window that leaves because another page opened held the focus while that page's heading asked for
 * it, and what opened the window is covered: the focus then goes to the page in view.
 */
export function useDialogFocus(): DialogFocus {
  const pathname = usePathname();
  const inView = useRef(pathname);
  useEffect(() => {
    inView.current = pathname;
  }, [pathname]);
  const [focus] = useState<DialogFocus>(() => {
    let held: HTMLElement | null = null;
    // The web's views call a ref with null as they leave, and do not run what it gave back.
    let letGo = (): void => undefined;
    return [
      (root) => {
        letGo();
        const host: unknown = root;
        if (!isElement(host)) {
          return () => undefined;
        }
        held = host;
        noteLayer(host);
        const release = keepTabInWindow(host);
        const leave = takeFocusFromModal(host);
        const unwatch = keepFocusThroughArrivals(host);
        const forget = keepFocusOnScrimPress(host);
        const openedOn = inView.current;
        letGo = () => {
          letGo = () => undefined;
          release();
          leave();
          unwatch();
          forget();
          held = null;
          if (inView.current === openedOn) return;
          const page = host.ownerDocument;
          // After the modal has let go of the focus.
          setTimeout(() => {
            restFocus(page);
          }, 0);
        };
        return () => {
          letGo();
        };
      },
      (focused) => {
        const host = held;
        if (!focused || host === null) {
          return;
        }
        // After the modal has finished placing the focus: it reads where the focus is as it goes.
        queueMicrotask(() => {
          const frame = frameIn(host);
          if (frame !== null && host.contains(host.ownerDocument.activeElement)) {
            passFocusIntoFrame(frame);
          }
        });
      },
    ];
  });
  return focus;
}

/** What stands in a window of its own over the page: a dialog, a sheet, a menu. */
const LAYER = '[aria-modal="true"]';

/**
 * Keeps the focus of a dialog that stands in its route and not in a modal's window: `root` fills the
 * window and its first view is the frame. While it `stands`, a focus that is outside the frame goes
 * to its first Tab stop, but for one in a layer over the page; Tab wraps at its ends; and Escape in
 * it, or on nothing, calls `onEscape`. A dialog that another route covered has the focus again where
 * it was. Gives back what the scrim does with a focus, which it never keeps. A phone's view stands
 * in no page: for one, nothing here does a thing.
 */
export function useRouteDialogFocus(
  root: RefObject<ViewInstance | null>,
  stands: boolean,
  onEscape: () => void,
): (focused: boolean) => void {
  const escape = useRef(onEscape);
  useEffect(() => {
    escape.current = onEscape;
  }, [onEscape]);
  const kept = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const host: unknown = root.current;
    if (!stands || !isElement(host)) return undefined;
    const page = host.ownerDocument;
    const settle = (): void => {
      const active = page.activeElement;
      const frame = frameIn(host);
      if (!host.isConnected || frame === null || host.contains(active)) return;
      if (isElement(active) && active.closest(LAYER) !== null) return;
      const before = kept.current;
      if (before !== null && host.contains(before) && inReach(before)) {
        before.focus();
        if (page.activeElement === before) return;
      }
      passFocusToStart(frame);
    };
    // Once the whole of the change is drawn: until then the frame may still be out of sight.
    queueMicrotask(settle);
    const release = keepTabInWindow(host);
    const unwatch = keepFocusThroughArrivals(host);
    // The key goes down and comes up here, or it belongs to a layer that closed between the two.
    let down = false;
    const isHere = (event: KeyboardEvent): boolean =>
      event.key === 'Escape' &&
      !event.isComposing &&
      [...page.querySelectorAll(LAYER)].every((each) => each === frameIn(host) || !inReach(each));
    const onDown = (event: KeyboardEvent): void => {
      down = isHere(event);
    };
    const onUp = (event: KeyboardEvent): void => {
      if (down && isHere(event)) escape.current();
      down = false;
    };
    page.addEventListener('keydown', onDown, true);
    page.addEventListener('keyup', onUp, true);
    return () => {
      page.removeEventListener('keydown', onDown, true);
      page.removeEventListener('keyup', onUp, true);
      release();
      unwatch();
      const active = page.activeElement;
      kept.current = isElement(active) && host.contains(active) ? active : null;
    };
  }, [root, stands]);

  return (focused) => {
    const host: unknown = root.current;
    if (!focused || !isElement(host)) return;
    const frame = frameIn(host);
    if (frame !== null) passFocusIntoFrame(frame);
  };
}
