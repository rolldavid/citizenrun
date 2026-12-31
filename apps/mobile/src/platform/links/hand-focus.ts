import { FIRST_VIEW } from '@citizenrun/shared';

import { barToKeep, carryOut, hasControlsFor, pressesOn, withoutBar } from './early-presses';

/** How long a control the app has not drawn yet is waited for. */
const WAIT_MS = 1_000;
const STEP_MS = 50;
/** How long a view stays for the app's own controls somebody has used, and its announcement bar for the app's. */
const HOLD_MS = 5_000;

const FOCUSABLE = 'a[href],button,input,[tabindex="0"]';

/** Whether it has the focus now: what is hidden or out of reach takes none. */
function takesFocus(element: HTMLElement): boolean {
  element.focus({ preventScroll: true });
  return document.activeElement === element;
}

function linkIn(place: ParentNode | null, href: string): boolean {
  if (place === null) return false;
  return [...place.querySelectorAll<HTMLElement>('a[href]')].some(
    (link) => link.getAttribute('href') === href && takesFocus(link),
  );
}

/**
 * Takes the server's view off the page. With `list` the page the view stands for is there: what was
 * pressed and typed on the view is then done on the app's own controls, and a view that was used stays
 * until they are drawn. Its announcement bar stays by itself until the app has drawn one: the page never
 * waits for that. Without `list` the person gets something else, and the view goes as it is.
 */
export function removeView(view: HTMLElement, list: string | undefined): void {
  if (list === undefined) {
    takeOff(view, list, () => {
      view.remove();
    });
    return;
  }
  const until = Date.now() + HOLD_MS;
  const go = (): void => {
    if (!view.isConnected) return;
    const bar = barToKeep(view);
    const all = pressesOn(view);
    const presses = bar === null ? all : withoutBar(all);
    if (!hasControlsFor(presses) && Date.now() < until) {
      setTimeout(go, STEP_MS);
      return;
    }
    takeOff(view, list, () => {
      if (bar === null) view.remove();
      else leaveBar(view, bar);
    });
    carryOut(presses);
  };
  go();
}

/** Leaves the view's announcement bar over the page until the app has its own, with what was pressed on it. */
function leaveBar(view: HTMLElement, bar: Element): void {
  for (const part of [...view.children]) if (part !== bar) part.remove();
  view.setAttribute(FIRST_VIEW.barLeft, '');
  const until = Date.now() + HOLD_MS;
  const go = (): void => {
    if (!view.isConnected) return;
    if (barToKeep(view) !== null && Date.now() < until) {
      setTimeout(go, STEP_MS);
      return;
    }
    const presses = pressesOn(view);
    view.remove();
    carryOut(presses);
  };
  setTimeout(go, STEP_MS);
}

/**
 * Takes the view off, as `leave` does it. Where a link in it had the focus, the same link of the app has
 * it next: the one in the list first, `list` being its test id, then one in the frame. A list draws its
 * cells a moment later, so the link is waited for; one that does not come leaves the focus with the
 * first control of the list. What the person has reached meanwhile keeps it.
 */
function takeOff(view: HTMLElement, list: string | undefined, leave: () => void): void {
  const active = document.activeElement;
  const href = active !== null && view.contains(active) ? active.getAttribute('href') : null;
  leave();
  if (href === null) return;
  const drawnList = (): Element | null =>
    list === undefined ? null : document.querySelector(`[data-testid="${CSS.escape(list)}"]`);
  const find = (): boolean =>
    linkIn(drawnList(), href) || linkIn(document.getElementById('root'), href);
  if (find()) return;
  const until = Date.now() + WAIT_MS;
  const again = (): void => {
    if (document.activeElement !== null && document.activeElement !== document.body) return;
    if (find()) return;
    if (Date.now() < until) {
      setTimeout(again, STEP_MS);
      return;
    }
    const controls = drawnList()?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [];
    [...controls].some(takesFocus);
  };
  setTimeout(again, STEP_MS);
}
