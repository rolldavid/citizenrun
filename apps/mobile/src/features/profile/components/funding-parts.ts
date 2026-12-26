import { loadRecordCatalogs } from '@citizenrun/shared';

import { onDemand } from '@/lib/on-demand';

/**
 * What the person's page draws its Funding block with: the funding feature, through its index, with
 * the funding, record and method catalogs. Only a page whose person has a Funding block asks for
 * them, so the person's page carries none of them on its first load (D-448).
 */
export const { load: loadPersonFunding, useParts: useFundingParts } = onDemand(async () => {
  const [parts] = await Promise.all([import('@/features/funding'), loadRecordCatalogs()]);
  return parts;
});
