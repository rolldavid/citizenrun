// The Alaska party offices the family test runs the rules on, with every OfficeRef key the rules read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A member of a party's precinct committee (AS 15.10.170(a)), in the Municipality of Anchorage. */
export const PRECINCT_PARTY_COMMITTEE_MEMBER: FixtureOffice = {
  templateKey: 'precinct-party-committee-member',
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  schedule: 'ak_party_committee',
  trackSet: 'ak_party_no_filing',
  termYears: null,
  staggerGroup: null,
  countyGeoid: '02020',
  partisan: true,
  payAnnualCents: null,
  population: null,
};

/** A member of a party district committee (AS 15.80.010(25)), in the Municipality of Anchorage. */
export const PARTY_DISTRICT_COMMITTEE_MEMBER: FixtureOffice = {
  ...PRECINCT_PARTY_COMMITTEE_MEMBER,
  templateKey: 'party-district-committee-member',
  officeTypeId: 'party-committee',
};
