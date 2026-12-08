// The Massachusetts special-district office the family test runs the rules on, with every OfficeRef
// key the rules read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** The members a town elects to its housing authority (M.G.L. c. 121B, § 5), in Middlesex County. */
export const TOWN_HOUSING_AUTHORITY_MEMBERS: FixtureOffice = {
  templateKey: 'town-housing-authority-members',
  officeTypeId: 'special-district-other',
  jurisdictionKind: 'special_district',
  schedule: 'ma_district_town_election',
  trackSet: 'ma_district_town_nomination',
  termYears: 5,
  staggerGroup: null,
  countyGeoid: '25017',
  partisan: null,
  payAnnualCents: null,
  population: null,
};
