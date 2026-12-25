import { onDemand } from '@/lib/on-demand';
import type { PartsLoad } from '@/lib/on-demand';

import type * as ExploreMapPartsModule from './explore-map-parts';

/** The components that mount the map: the office map and the map of the district reveal. */
export type ExploreMapParts = typeof ExploreMapPartsModule;

/**
 * Every screen that draws a map reaches its components here, so they are one chunk, which a route
 * that draws no map never asks for (D-448).
 */
const mapParts = onDemand<ExploreMapParts>(() => import('./explore-map-parts'));

/** Loads the map components, once. A try that fails is forgotten, so the next one asks again. */
export const loadExploreMapParts = mapParts.load;

/** The parts when `wanted` and loaded, whether the last try failed, and a way to try again. */
export function useExploreMapLoad(wanted: boolean): PartsLoad<ExploreMapParts> {
  const load = mapParts.useParts(wanted);
  return wanted ? load : { ...load, parts: null };
}

/** The parts alone, for a page that shows its own drawing where the map's code did not arrive. */
export function useExploreMapParts(wanted: boolean): ExploreMapParts | null {
  return useExploreMapLoad(wanted).parts;
}
