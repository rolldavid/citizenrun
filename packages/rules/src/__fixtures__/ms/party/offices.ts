// The Mississippi party offices the family test runs the rules on, with every OfficeRef key the rules read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A member of a party's county executive committee (Miss. Code Ann. § 23-15-1053), in Hinds County. */
export const COUNTY_EXECUTIVE_COMMITTEE_MEMBER: FixtureOffice = {
  templateKey: 'county-executive-committee-member',
  officeTypeId: 'party-committee',
  jurisdictionKind: 'party',
  schedule: 'ms_party_county_executive',
  trackSet: 'ms_party_no_filing',
  termYears: null,
  staggerGroup: null,
  countyGeoid: '28049',
  partisan: true,
  payAnnualCents: null,
  population: null,
};
