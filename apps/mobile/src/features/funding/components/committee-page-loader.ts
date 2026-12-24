import { onDemand } from '@/lib/on-demand';

/**
 * Loads what draws a committee. The route asks for it as it opens, beside the catalogs and the
 * committee's own request, so its first load carries the frame and the loading blocks (D-448).
 */
export const { load: loadCommitteePage, useParts: useCommitteePage } = onDemand(
  () => import('./committee-page'),
);
