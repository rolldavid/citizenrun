// The Kentucky party offices the family test runs the rules on, with every OfficeRef key the rules read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A member of a party's county executive committee (KRS 117.035(2)(a)3.), in Jefferson County. */
export const COUNTY_EXECUTIVE_COMMITTEE_MEMBER: FixtureOffice = {
  templateKey: 'county-executive-committee-member',
  officeTypeId: 'party-committee',
  jurisdictionKind: 'party',
  schedule: 'ky_party_county_executive',
  trackSet: 'ky_party_no_filing',
  termYears: null,
  staggerGroup: null,
  countyGeoid: '21111',
  partisan: true,
  payAnnualCents: null,
  population: null,
};
