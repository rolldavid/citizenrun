// The Nevada party offices the family test runs the rules on, with every OfficeRef key the rules
// read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A delegate to the party's county or state convention, elected at a precinct meeting, in Clark County. */
export const CONVENTION_DELEGATE: FixtureOffice = {
  templateKey: 'convention-delegate',
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  schedule: 'nv_party_meeting',
  trackSet: 'nv_party_no_filing',
  termYears: null,
  staggerGroup: null,
  countyGeoid: '32003',
  partisan: true,
  payAnnualCents: null,
  population: null,
};

/** A member of the county party's central committee, in Clark County. */
export const CENTRAL_COMMITTEE_MEMBER: FixtureOffice = {
  ...CONVENTION_DELEGATE,
  templateKey: 'county-central-committee-member',
  officeTypeId: 'party-committee',
};
