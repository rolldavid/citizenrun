// The Delaware party offices the family test runs the rules on, with every OfficeRef key the rules read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A member of a party's county committee (15 Del. C. § 101(9)), in Kent County. */
export const COUNTY_COMMITTEE_MEMBER: FixtureOffice = {
  templateKey: 'county-committee-member',
  officeTypeId: 'party-committee',
  jurisdictionKind: 'party',
  schedule: 'de_party_county_committee',
  trackSet: 'de_party_no_filing',
  termYears: null,
  staggerGroup: null,
  countyGeoid: '10001',
  partisan: true,
  payAnnualCents: null,
  population: null,
};
