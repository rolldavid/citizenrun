import { onDemand } from '@/lib/on-demand';

/**
 * Loads what draws the published rule. The route asks for it as it opens, beside the catalogs and
 * the page's own requests, so its first load carries the frame and the loading lines (D-448).
 */
export const { load: loadMethodPage, useParts: useMethodPage } = onDemand(
  () => import('./method-page'),
);
