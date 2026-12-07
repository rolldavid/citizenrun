// The New Mexico party offices the family test runs the rules on, with every OfficeRef key the rules
// read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A delegate to the party's conventions, elected at a party meeting, in Bernalillo County. */
export const CONVENTION_DELEGATE: FixtureOffice = {
  templateKey: 'convention-delegate',
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  schedule: 'nm_party_meeting',
  trackSet: 'nm_party_no_filing',
  termYears: null,
  staggerGroup: null,
  countyGeoid: '35001',
  partisan: true,
  payAnnualCents: null,
  population: null,
};

/** A member of the county party's central committee, in Bernalillo County. */
export const CENTRAL_COMMITTEE_MEMBER: FixtureOffice = {
  ...CONVENTION_DELEGATE,
  templateKey: 'county-central-committee-member',
  officeTypeId: 'party-committee',
};
