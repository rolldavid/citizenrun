import { onDemand } from '@/lib/on-demand';

/**
 * Loads what draws one topic's votes. The route asks for it as it opens, beside the catalogs and
 * the topic's own request, so its first load carries the frame and the loading blocks (D-448).
 */
export const { load: loadRecordIssuePage, useParts: useRecordIssuePage } = onDemand(
  () => import('./record-issue-page'),
);
