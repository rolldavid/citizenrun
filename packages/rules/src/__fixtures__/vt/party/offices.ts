// The Vermont party offices the family test runs the rules on, with every OfficeRef key the rules read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A member of a party's town committee (17 V.S.A. § 2304(a)(1)), in Chittenden County. */
export const TOWN_COMMITTEE_MEMBER: FixtureOffice = {
  templateKey: 'town-committee-member',
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  schedule: 'vt_party_no_public_election',
  trackSet: 'vt_party_no_filing',
  termYears: 2,
  staggerGroup: null,
  countyGeoid: '50007',
  partisan: true,
  payAnnualCents: null,
  population: null,
};

/** A party's delegate to its county committee (17 V.S.A. §§ 2305(a)(2), 2308), in Chittenden County. */
export const COUNTY_COMMITTEE_MEMBER: FixtureOffice = {
  ...TOWN_COMMITTEE_MEMBER,
  templateKey: 'county-committee-member',
  officeTypeId: 'party-committee',
};
