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
