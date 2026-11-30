import { useEffect, useState } from 'react';

import type * as ExploreMapPartsModule from './explore-map-parts';

/** The components that mount the map: the office map and the map of the district reveal. */
export type ExploreMapParts = typeof ExploreMapPartsModule;

/** The parts, once loaded; null before. */
let loaded: ExploreMapParts | null = null;
let loading: Promise<ExploreMapParts> | null = null;

/**
 * Loads the map components, once. Every screen that draws a map reaches them here, so they are one
 * chunk, which a route that draws no map never asks for (D-448).
 */
export function loadExploreMapParts(): Promise<ExploreMapParts> {
  loading ??= import('./explore-map-parts').then((parts) => {
    loaded = parts;
    return parts;
  });
  return loading;
}

/** The parts when `wanted` and loaded, else null; the caller draws again once they have loaded. */
export function useExploreMapParts(wanted: boolean): ExploreMapParts | null {
  const [, setLoaded] = useState(loaded !== null);
  useEffect(() => {
    if (!wanted || loaded !== null) return undefined;
    let live = true;
    void loadExploreMapParts().then(() => {
      if (live) setLoaded(true);
    });
    return () => {
      live = false;
    };
  }, [wanted]);
  return wanted ? loaded : null;
}
