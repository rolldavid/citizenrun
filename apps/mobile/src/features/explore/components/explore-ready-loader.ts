import { onDemand } from '@/lib/on-demand';

/**
 * Loads what draws a ready Explore. The screen asks for it as it mounts, beside its own requests,
 * so the route carries its frame and its loading blocks on its first load (D-448).
 */
export const { load: loadExploreReady, useParts: useExploreReady } = onDemand(
  () => import('./explore-ready'),
);
