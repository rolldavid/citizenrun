import { loadMessageCatalogs } from '@citizenrun/shared';

import { onDemand } from '@/lib/on-demand';

/**
 * Loads what draws a ready inbox. The list asks for it as it mounts, beside the inbox's own
 * request, so the routes of Messages carry the filters and the loading rows on their first load
 * (D-448).
 */
export const { load: loadInboxReady, useParts: useInboxReady } = onDemand(async () => {
  // The words come with the code, so no key is ever drawn in their place.
  const [parts] = await Promise.all([import('./inbox-ready'), loadMessageCatalogs()]);
  return parts;
});
