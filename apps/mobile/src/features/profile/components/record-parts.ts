import { loadRecordCatalogs } from '@citizenrun/shared';

import { onDemand } from '@/lib/on-demand';

/**
 * What the person's page draws its Record block with: the record feature, through its index, with
 * the record catalogs. Only a page whose person has a Record block asks for them, so the person's
 * page carries none of them on its first load (D-448).
 */
const recordCode = onDemand(async () => {
  const [parts] = await Promise.all([import('@/features/record'), loadRecordCatalogs()]);
  return parts;
});

// Named one by one: the web build finds the module of a name by its own export.
export const loadPersonRecord = recordCode.load;
export const useRecordParts = recordCode.useParts;
