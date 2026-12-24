import { onDemand } from '@/lib/on-demand';

/**
 * Loads the studio, which draws slides with the cards' own layout and faces. No other route needs
 * those, and Create opens without them: its frame is there at once, and the studio follows (D-448).
 */
export const { load: loadStudio, useParts: useStudio } = onDemand(
  () => import('./studio/create-studio'),
);
