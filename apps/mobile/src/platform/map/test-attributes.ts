import type { MapStatus } from './types';

// PM-map: the values of the web container's `data-map-*` attributes (TC-38, D-544). Pure.

/** The caller's layer ids present on the map, in the map's order, joined by commas. */
export function layersAttribute(
  orderOnMap: readonly string[],
  callerIds: readonly string[],
): string {
  const caller = new Set(callerIds);
  return orderOnMap.filter((id) => caller.has(id)).join(',');
}

/** `data-map-state` and `data-map-style-errors`: the error count for `ready`, `0` otherwise. */
export function statusAttributes(status: MapStatus): {
  state: 'loading' | 'ready' | 'error';
  styleErrors: string;
} {
  switch (status.kind) {
    case 'loading':
      return { state: 'loading', styleErrors: '0' };
    case 'ready':
      return { state: 'ready', styleErrors: String(status.styleErrors) };
    case 'error':
      return { state: 'error', styleErrors: '0' };
  }
}
