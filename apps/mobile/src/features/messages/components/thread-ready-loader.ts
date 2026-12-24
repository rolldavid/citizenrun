import { onDemand } from '@/lib/on-demand';

/**
 * Loads what draws a ready thread. The screen asks for it as it mounts, beside the thread's own
 * requests, so the route carries its frame and its loading blocks on its first load (D-448).
 */
export const { load: loadThreadReady, useParts: useThreadReady } = onDemand(
  () => import('./thread-ready'),
);
