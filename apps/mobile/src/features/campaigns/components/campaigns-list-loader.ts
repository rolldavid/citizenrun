import { onDemand } from '@/lib/on-demand';

/**
 * Loads what draws the list and what stands over it. The screen asks for it as it mounts, beside its
 * own request, so the route carries its title and its loading blocks on its first load (D-448).
 */
export const { load: loadCampaignsList, useParts: useCampaignsList } = onDemand(
  () => import('./campaigns-list'),
);
