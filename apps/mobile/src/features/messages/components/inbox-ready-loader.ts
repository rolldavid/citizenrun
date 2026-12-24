import { onDemand } from '@/lib/on-demand';

/**
 * Loads what draws a ready inbox. The list asks for it as it mounts, beside the inbox's own
 * request, so the routes of Messages carry the tabs and the loading rows on their first load (D-448).
 */
export const { load: loadInboxReady, useParts: useInboxReady } = onDemand(
  () => import('./inbox-ready'),
);
