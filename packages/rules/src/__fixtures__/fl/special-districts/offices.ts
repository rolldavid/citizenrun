// The special-district offices the family's fixtures run the rules on, with every OfficeRef key
// the part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function office(
  templateKey: string,
  officeTypeId: string,
  staggerGroup: string | null,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'special_district',
    schedule: 'fl_district_general',
    trackSet: 'fl_district_qualifying',
    termYears: 4,
    staggerGroup,
    countyGeoid: null,
    partisan: false,
    payAnnualCents: null,
    population: null,
  };
}

/** An independent special fire control district commissioner (s. 191.005). */
export const FIRE_COMMISSIONER = office(
  'fire-control-district-commissioners',
  'fire-district-board',
  null,
);
/** A soil and water conservation district supervisor (s. 582.18). */
export const SOIL_SUPERVISOR = office(
  'soil-water-conservation-district-supervisors',
  'soil-water-conservation-board',
  null,
);
/** A mosquito control district commissioner, on the county officers' cycle (s. 388.101). */
export const MOSQUITO_COMMISSIONER = office(
  'mosquito-control-district-commissioners',
  'special-district-other',
  'A',
);
