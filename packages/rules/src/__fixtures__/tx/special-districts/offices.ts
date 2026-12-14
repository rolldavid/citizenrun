// The Texas special-district offices the family's fixtures run the rules on. Not a fixture file;
// the fixtures import it.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A municipal utility district's five directors (Water Code §§ 49.103, 54.101), filing under ch. 144. */
export const MUD_DIRECTORS: FixtureOffice = {
  templateKey: 'municipal-utility-district-directors',
  officeTypeId: 'water-district-board',
  jurisdictionKind: 'special_district',
  schedule: 'tx_district_may_even',
  trackSet: 'tx_local',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};

/** A drainage district's three directors in Calhoun, Matagorda or Victoria County (§ 56.064(b)). */
export const ODD_YEAR_DRAINAGE_DIRECTORS: FixtureOffice = {
  templateKey: 'drainage-district-directors-odd-years',
  officeTypeId: 'water-district-board',
  jurisdictionKind: 'special_district',
  schedule: 'tx_district_may_odd',
  trackSet: 'tx_local',
  termYears: 2,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};
