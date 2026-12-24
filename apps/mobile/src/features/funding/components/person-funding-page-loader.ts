import { onDemand } from '@/lib/on-demand';

/**
 * Loads what draws a person's Funding. The route asks for it as it opens, beside the catalogs and
 * the person's own request, so its first load carries the frame and the loading blocks (D-448).
 */
export const { load: loadPersonFundingPage, useParts: usePersonFundingPage } = onDemand(
  () => import('./person-funding-page'),
);
