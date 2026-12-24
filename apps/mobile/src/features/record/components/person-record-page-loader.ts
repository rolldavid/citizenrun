import { onDemand } from '@/lib/on-demand';

/**
 * Loads what draws a person's Record. The route asks for it as it opens, beside the catalogs and
 * the person's own request, so its first load carries the frame and the loading blocks (D-448).
 */
export const { load: loadPersonRecordPage, useParts: usePersonRecordPage } = onDemand(
  () => import('./person-record-page'),
);
