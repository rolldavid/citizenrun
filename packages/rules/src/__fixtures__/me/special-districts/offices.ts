// The Maine special-district office the family test runs the rules on, with every OfficeRef key the
// rules read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** The elected supervisors of a soil and water conservation district (12 M.R.S. 101(1)), in Cumberland County. */
export const SWCD_SUPERVISORS: FixtureOffice = {
  templateKey: 'swcd-supervisors',
  officeTypeId: 'soil-water-conservation-board',
  jurisdictionKind: 'special_district',
  schedule: 'me_district_swcd',
  trackSet: 'me_district_swcd_petition',
  termYears: 3,
  staggerGroup: null,
  countyGeoid: '23005',
  partisan: null,
  payAnnualCents: null,
  population: null,
};
