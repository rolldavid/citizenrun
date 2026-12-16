// The Wisconsin special-district office the family test runs the rules on, with every OfficeRef key
// the rules read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A lake district's three elected commissioners (Wis. Stat. 33.28(2)(c)). */
export const LAKE_COMMISSIONERS: FixtureOffice = {
  templateKey: 'lake-district-commissioners',
  officeTypeId: 'special-district-other',
  jurisdictionKind: 'special_district',
  schedule: 'wi_district_annual_meeting',
  trackSet: 'wi_district_no_papers',
  termYears: 3,
  staggerGroup: null,
  countyGeoid: null,
  partisan: null,
  payAnnualCents: null,
  population: null,
};
