// The Maine party offices the family test runs the rules on, with every OfficeRef key the rules read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A member of a party's municipal committee (21-A M.R.S. §311, §315), in Cumberland County. */
export const MUNICIPAL_COMMITTEE_MEMBER: FixtureOffice = {
  templateKey: 'municipal-committee-member',
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  schedule: 'me_party_no_public_election',
  trackSet: 'me_party_no_filing',
  termYears: null,
  staggerGroup: null,
  countyGeoid: '23005',
  partisan: true,
  payAnnualCents: null,
  population: null,
};

/** A member of a party's county committee (21-A M.R.S. §321(2)(F)), in Cumberland County. */
export const COUNTY_COMMITTEE_MEMBER: FixtureOffice = {
  ...MUNICIPAL_COMMITTEE_MEMBER,
  templateKey: 'county-committee-member',
  officeTypeId: 'party-committee',
};
