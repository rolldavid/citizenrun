import { loadMessageCatalogs } from '@citizenrun/shared';

import { onDemand } from '@/lib/on-demand';

/**
 * Loads what draws a ready thread. The screen asks for it as it mounts, beside the thread's own
 * requests, so the route carries its frame and its loading blocks on its first load (D-448).
 */
export const { load: loadThreadReady, useParts: useThreadReady } = onDemand(async () => {
  // The words come with the code, so no key is ever drawn in their place.
  const [parts] = await Promise.all([import('./thread-ready'), loadMessageCatalogs()]);
  return parts;
});
