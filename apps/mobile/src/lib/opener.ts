/** What the web's element of the page has; a phone has no document and no element. */
export type FocusTarget = { focus: () => void; isConnected: boolean };

let noted: FocusTarget | null = null;

/** The element that has the focus now, or null where nothing has it or there is no page, as on a phone. */
export function focusedNow(): FocusTarget | null {
  return focusedElement();
}

function focusedElement(): HTMLElement | null {
  const held: { document?: Document } = globalThis;
  const page = held.document;
  const active = page?.activeElement ?? null;
  if (page === undefined || active === null || active === page.body) return null;
  return active instanceof HTMLElement ? active : null;
}

/** Keeps what has the focus as a route is asked for: the control the next screen is opened from. */
export function noteOpener(): void {
  noted = focusedNow();
}

/**
 * What the screen being drawn was opened from. The navigator puts the page under a new screen out
 * of reach at once, and a screen whose code is still on its way is drawn after that, with the
 * focus on nothing: the control noted as the route was asked for is then the one. Reading changes
 * nothing, because a first drawing may be thrown away; the next route asked for writes a new note.
 */
export function openerNow(): FocusTarget | null {
  return focusedNow() ?? noted;
}

const layers = new WeakMap<object, HTMLElement>();

/** Keeps what has the focus as a layer over the page comes to stand in `box`: what opened it. */
export function noteLayer(box: object): void {
  const from = focusedElement();
  if (from !== null) layers.set(box, from);
}

/**
 * Where the focus can go back to after what is being opened now, the nearest first: the control just
 * pressed, then, where that stands in a layer, what opened the layer, and so on out to the page. A
 * layer that closes as it opens the next takes its own controls with it. Empty on a phone.
 */
export function waysBack(): readonly FocusTarget[] {
  const ways: HTMLElement[] = [];
  let next = focusedElement();
  while (next !== null && !ways.includes(next)) {
    ways.push(next);
    let around: HTMLElement | null = next;
    while (around !== null && !layers.has(around)) around = around.parentElement;
    next = around === null ? null : (layers.get(around) ?? null);
  }
  return ways;
}
