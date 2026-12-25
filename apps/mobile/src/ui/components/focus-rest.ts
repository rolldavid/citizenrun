// Where the focus goes on the web when the layer or the screen that held it has left and nothing
// took it (DS-focus). A phone's view stands in no page: for one, every function here does nothing.

/** The level 1 heading of a screen, as the page draws it. */
const LEVEL_ONE = 'h1, [role="heading"][aria-level="1"]';
/** The page's main content: the shell's content slot, or a screen's own. */
const MAIN = '[role="main"], main';
/** What a layer over the page, or a screen in front of another, keeps out of the keyboard's reach. */
const HELD_OUT = '[inert], [aria-hidden="true"]';

/** True for a view's element on the web; false for a phone's view, which stands in no page. */
export function isElement(host: unknown): host is HTMLElement {
  return (
    typeof host === 'object' &&
    host !== null &&
    'ownerDocument' in host &&
    'querySelectorAll' in host &&
    typeof host.querySelectorAll === 'function'
  );
}

/** The page a view's element stands in on the web; null for a phone's view, which has none. */
export function pageOf(host: unknown): Document | null {
  return isElement(host) ? host.ownerDocument : null;
}

/** True where the keyboard can reach `element`: nothing holds it out, and the page draws it. */
export function inReach(element: Element): boolean {
  if (element.closest(HELD_OUT) !== null) {
    return false;
  }
  // A screen the navigator keeps under the top of a stack is hidden by a box around it.
  const view = element.ownerDocument.defaultView;
  if (view !== null) {
    for (let at: Element | null = element; at !== null; at = at.parentElement) {
      const style = view.getComputedStyle(at);
      if (style.display === 'none' || style.visibility === 'hidden') {
        return false;
      }
    }
  }
  // Not every page can say what it draws; one that cannot is taken to draw the element.
  const drawn: unknown = Reflect.get(element, 'checkVisibility');
  return typeof drawn !== 'function' || Reflect.apply(drawn, element, []) !== false;
}

function firstInReach(page: Document, selector: string): HTMLElement | null {
  for (const element of page.querySelectorAll<HTMLElement>(selector)) {
    if (inReach(element)) {
      return element;
    }
  }
  return null;
}

/** The first link to `href` that the keyboard can reach: what opened the route at that address. */
export function linkTo(page: Document, href: string): HTMLElement | null {
  for (const link of page.querySelectorAll<HTMLElement>('a[href]')) {
    if (link.getAttribute('href') === href && inReach(link)) {
      return link;
    }
  }
  return null;
}

/** True while the focus rests on nothing: on the page itself, where a control that left put it. */
export function isLost(page: Document): boolean {
  const active = page.activeElement;
  return active === null || active === page.body || active === page.documentElement;
}

/**
 * Gives the focus a place when it rests on nothing. First `opener`, what opened the layer that
 * left, when there is one; else the level 1 heading of the screen in view, as after a route change;
 * else the page's main content, so the next Tab starts there. While a control has the focus,
 * nothing moves.
 */
export function restFocus(page: Document, opener: HTMLElement | null = null): void {
  if (!isLost(page)) {
    return;
  }
  for (const place of [opener, firstInReach(page, LEVEL_ONE), firstInReach(page, MAIN)]) {
    if (place === null) {
      continue;
    }
    place.focus();
    if (page.activeElement === place) {
      return;
    }
  }
}
