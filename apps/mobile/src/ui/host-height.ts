/** A view that can say its height at once, before it is painted. */
type SizedHost = { getBoundingClientRect: () => { height: number } };

function isSized(host: unknown): host is SizedHost {
  return (
    typeof host === 'object' &&
    host !== null &&
    'getBoundingClientRect' in host &&
    typeof host.getBoundingClientRect === 'function'
  );
}

/** How high a view is drawn, asked before the first paint; null where the platform cannot tell yet. */
export function heightOfHost(host: unknown): number | null {
  const height = isSized(host) ? host.getBoundingClientRect().height : 0;
  return height > 0 ? height : null;
}

/**
 * How wide a view is laid out, asked before the first paint and as its layout event says it: a move or
 * a scale of what holds it does not count. Null where the platform cannot tell yet.
 */
export function widthOfHost(host: unknown): number | null {
  const width =
    typeof host === 'object' && host !== null && 'offsetWidth' in host ? host.offsetWidth : 0;
  return typeof width === 'number' && width > 0 ? width : null;
}
