/**
 * The browser's element behind a view, for the listeners only a page has; null on a phone. A phone's
 * view may name `addEventListener` and hold nothing there, so the method itself is asked for.
 */
export function pageElement(host: unknown): HTMLElement | null {
  if (typeof host !== 'object' || host === null || !('addEventListener' in host)) return null;
  if (typeof host.addEventListener !== 'function') return null;
  return host as HTMLElement; // only a browser's element has the method
}
