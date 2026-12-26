import { loadRecordCatalogs } from '@citizenrun/shared';

import { onDemand } from '@/lib/on-demand';

/**
 * What the person's page draws its Funding block with: the funding feature, through its index, with
 * the funding, record and method catalogs. Only a page whose person has a Funding block asks for
 * them, so the person's page carries none of them on its first load (D-448).
 */
const fundingCode = onDemand(async () => {
  const [parts] = await Promise.all([import('@/features/funding'), loadRecordCatalogs()]);
  return parts;
});

// Named one by one: the web build finds the module of a name by its own export.
export const loadPersonFunding = fundingCode.load;
export const useFundingParts = fundingCode.useParts;
