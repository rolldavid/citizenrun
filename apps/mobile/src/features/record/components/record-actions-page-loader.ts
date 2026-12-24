import { onDemand } from '@/lib/on-demand';

/**
 * Loads what draws a person's executive actions. The route asks for it as it opens, beside the
 * catalogs and the list's own request, so its first load carries the frame and the loading blocks
 * (D-448).
 */
export const { load: loadRecordActionsPage, useParts: useRecordActionsPage } = onDemand(
  () => import('./record-actions-page'),
);
