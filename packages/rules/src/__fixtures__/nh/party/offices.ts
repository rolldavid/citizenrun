// The New Hampshire party office the family test runs the rules on, with every OfficeRef key the
// rules read.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A member of a party's county committee (RSA 667:22), in Hillsborough County. */
export const COUNTY_COMMITTEE_MEMBER: FixtureOffice = {
  templateKey: 'county-committee-member',
  officeTypeId: 'party-committee',
  jurisdictionKind: 'party',
  schedule: 'nh_party_no_public_election',
  trackSet: 'nh_party_no_filing',
  termYears: 2,
  staggerGroup: null,
  countyGeoid: '33011',
  partisan: true,
  payAnnualCents: null,
  population: null,
};
