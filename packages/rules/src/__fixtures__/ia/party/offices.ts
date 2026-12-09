// The Iowa party offices the family test runs the rules on, with every OfficeRef key the rules read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A county central committee member elected at a party's precinct caucus (Iowa Code § 43.99), in Polk County. */
export const PRECINCT_COMMITTEE_MEMBER: FixtureOffice = {
  templateKey: 'precinct-committee-member',
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  schedule: 'ia_party_precinct_caucus',
  trackSet: 'ia_party_no_filing',
  termYears: 2,
  staggerGroup: null,
  countyGeoid: '19153',
  partisan: true,
  payAnnualCents: null,
  population: null,
};

/** A delegate to the county convention elected at the same caucus (Iowa Code § 43.90), in Polk County. */
export const COUNTY_CONVENTION_DELEGATE: FixtureOffice = {
  ...PRECINCT_COMMITTEE_MEMBER,
  templateKey: 'county-convention-delegate',
};
