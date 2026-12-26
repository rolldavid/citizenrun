import { onDemand } from '@/lib/on-demand';

/**
 * Loads what draws all of a person's votes. The route asks for it as it opens, beside the catalogs
 * and the list's own request, so its first load carries the frame and the loading blocks (D-448).
 */
export const { load: loadRecordVotesPage, useParts: useRecordVotesPage } = onDemand(
  () => import('./record-votes-page'),
);
