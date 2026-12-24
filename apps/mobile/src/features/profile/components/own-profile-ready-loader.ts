import { onDemand } from '@/lib/on-demand';

/**
 * Loads what draws the viewer's own profile. The screen asks for it as it mounts, beside its own
 * requests, so the route carries its frame and its loading blocks on its first load (D-448).
 */
export const { load: loadOwnProfileReady, useParts: useOwnProfileReady } = onDemand(
  () => import('./own-profile-ready'),
);
