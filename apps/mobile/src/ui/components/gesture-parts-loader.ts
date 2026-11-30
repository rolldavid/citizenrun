import { useEffect, useState } from 'react';

import type * as GesturePartsModule from './gesture-parts';

/** What src/ui draws with the gesture library: C-List's pull, C-PullToRefresh and C-MapSheet. */
export type GestureParts = typeof GesturePartsModule;

/** The parts, once loaded; null before. */
let loaded: GestureParts | null = null;
let loading: Promise<GestureParts> | null = null;

/**
 * Loads the parts drawn with the gesture library, once. Every user of the library reaches it here,
 * so it is one chunk, which a route that draws none of the parts never asks for (D-448).
 */
export function loadGestureParts(): Promise<GestureParts> {
  loading ??= import('./gesture-parts').then((parts) => {
    loaded = parts;
    return parts;
  });
  return loading;
}

/** Settles once any load already asked for has finished, so a test file can end after it (D-448). */
export function gesturePartsSettled(): Promise<void> {
  return loading === null
    ? Promise.resolve()
    : loading.then(
        () => undefined,
        () => undefined,
      );
}

/** The parts when `wanted` and loaded, else null; the caller draws again once they have loaded. */
export function useGestureParts(wanted: boolean): GestureParts | null {
  const [, setLoaded] = useState(loaded !== null);
  useEffect(() => {
    if (!wanted || loaded !== null) return undefined;
    let live = true;
    void loadGestureParts().then(() => {
      if (live) setLoaded(true);
    });
    return () => {
      live = false;
    };
  }, [wanted]);
  return wanted ? loaded : null;
}
