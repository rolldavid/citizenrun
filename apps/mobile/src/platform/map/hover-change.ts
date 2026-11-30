import type { MapFeature } from './types';

// PM-map: when the web surface reports a hover. Pure.

/** `<layerId>:<id>` of the first feature; null when there is none or its id is null. */
export function hoverKeyOf(features: readonly MapFeature[]): string | null {
  const first = features[0];
  if (first === undefined || first.id === null) return null;
  return `${first.layerId}:${String(first.id)}`;
}

/** Whether the feature under the pointer is another one than before. */
export function hoverChanged(previous: string | null, next: string | null): boolean {
  return previous !== next;
}
