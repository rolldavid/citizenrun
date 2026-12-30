import { onDemand } from '@/lib/on-demand';

import { loadPersonPage } from './person-page-loader';

/**
 * Loads all that a person's page reads, does and draws, beside the person's own request: the route's
 * first load carries that request, the frame and the loading blocks alone (D-448).
 */
export const { load: loadPersonLive, useParts: usePersonLive } = onDemand(async () => {
  const [live] = await Promise.all([import('./person-live'), loadPersonPage()]);
  return live;
});
