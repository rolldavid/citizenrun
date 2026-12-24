import { onDemand } from '@/lib/on-demand';

/**
 * Loads what the composer draws after its first stage. The screen asks for it as it mounts, so it
 * has arrived by the time a photo is chosen, and the route opens without it (D-448).
 */
export const { load: loadCreateLater, useParts: useCreateLater } = onDemand(
  () => import('./create-later'),
);
