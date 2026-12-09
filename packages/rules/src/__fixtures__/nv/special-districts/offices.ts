// The Nevada special-district offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

function office(templateKey: string, officeTypeId: string, schedule: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'special_district',
    schedule,
    trackSet: 'nv_district_nonpartisan',
    termYears: 4,
    staggerGroup: null,
    countyGeoid: null,
    partisan: false,
    payAnnualCents: null,
    population: null,
  };
}

/** A general improvement district trustee: elected at the biennial election of the district (318.095). */
export const GID_TRUSTEE = office(
  'general-improvement-district-trustees',
  'special-district-other',
  'nv_district_biennial',
);

/** A trustee of a general improvement district furnishing water or sewerage (318.095). */
export const GID_WATER_TRUSTEE = office(
  'general-improvement-district-water-trustees',
  'water-district-board',
  'nv_district_biennial',
);

/** A conservation district supervisor: a mass meeting or the general election (548.285). */
export const CONSERVATION_SUPERVISOR = office(
  'conservation-district-supervisors',
  'soil-water-conservation-board',
  'nv_district_conservation',
);
