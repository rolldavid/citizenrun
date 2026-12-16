// The fixture offices of Wyoming's municipal family, with only the keys the part reads
// (data/templates/wy/municipal.yaml).
import type { OfficeRef } from '../../../types.ts';

export type FixtureOffice = Partial<OfficeRef> &
  Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>;

function council(templateKey: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    schedule: 'wy_muni_general',
    trackSet: 'wy_muni_nonpartisan',
    partisan: false,
    termYears: 4,
    staggerGroup: null,
  };
}

/** Cheyenne's council by ward, and Laramie's (the cities' own pages). */
export const CHEYENNE_COUNCIL = council('cheyenne-council');
export const LARAMIE_COUNCIL = council('laramie-council');

/** Pinedale's council, elected in May under its charter ordinance (22-23-202). */
export const PINEDALE_COUNCIL: FixtureOffice = {
  templateKey: 'pinedale-council',
  officeTypeId: 'city-council',
  jurisdictionKind: 'city',
  schedule: 'wy_muni_town_may',
  trackSet: 'wy_muni_charter',
  partisan: false,
  termYears: 4,
  staggerGroup: 'A',
};
