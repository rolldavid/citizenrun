import type { OfficeSectionAddress } from '@citizenrun/shared';

import { useSectionLanding as useLanding } from '@/ui/use-section-landing';
import type { SectionLanding } from '@/ui/use-section-landing';

import type { OfficeBlockId } from './present-office';

/** The blocks that answer an address, the first one the page has. */
export const SECTION_BLOCKS: Readonly<Record<OfficeSectionAddress, readonly OfficeBlockId[]>> = {
  // While the last vote has no result, its ballot is what the page has of it, above older results.
  // An office won by electoral votes has its results, state by state, in how it is won.
  results: ['lastBallot', 'results', 'electoral'],
};

/** Opens the office page at the section its address names (`?section=results`). */
export function useSectionLanding(
  section: OfficeSectionAddress | null,
  land: (id: OfficeBlockId, first: boolean) => boolean,
): SectionLanding {
  return useLanding(section, SECTION_BLOCKS, land);
}
