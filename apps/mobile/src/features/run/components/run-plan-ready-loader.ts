import { loadCalendarWords } from '@citizenrun/shared';

import { onDemand } from '@/lib/on-demand';

/**
 * Loads what draws a ready run plan. The screen asks for it as it mounts, beside the plan's own
 * request, so the route carries its frame and its loading blocks on its first load (D-448).
 */
export const { load: loadRunPlanReady, useParts: useRunPlanReady } = onDemand(async () => {
  const [parts] = await Promise.all([import('./run-plan-ready'), loadCalendarWords()]);
  return parts;
});
