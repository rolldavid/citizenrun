import { onDemand } from '@/lib/on-demand';

/**
 * Loads what draws a ready Activity. The screen asks for it as it mounts, beside its own requests,
 * so the route carries its frame and its loading rows on its first load (D-448).
 */
export const { load: loadActivityList, useParts: useActivityList } = onDemand(
  () => import('./activity-list'),
);
