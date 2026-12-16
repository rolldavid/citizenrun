// The New Hampshire special-district offices the family test runs the rules on, with every OfficeRef
// key the rules read: a village district's commissioners and clerk (RSA 670:2).
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** The commissioners of a village water district, in Merrimack County. */
export const VILLAGE_WATER_COMMISSIONERS: FixtureOffice = {
  templateKey: 'village-water-commissioners',
  officeTypeId: 'water-district-board',
  jurisdictionKind: 'special_district',
  schedule: 'nh_district_village_meeting',
  trackSet: 'nh_district_village_nomination',
  termYears: 1,
  staggerGroup: null,
  countyGeoid: '33013',
  partisan: false,
  payAnnualCents: null,
  population: null,
};

/** The clerk of a village fire precinct, in Carroll County. */
export const VILLAGE_FIRE_CLERK: FixtureOffice = {
  templateKey: 'village-fire-clerk',
  officeTypeId: 'special-district-other',
  jurisdictionKind: 'special_district',
  schedule: 'nh_district_village_meeting',
  trackSet: 'nh_district_village_nomination',
  termYears: 1,
  staggerGroup: null,
  countyGeoid: '33003',
  partisan: false,
  payAnnualCents: null,
  population: null,
};
