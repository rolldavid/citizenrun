// The Oklahoma party offices the family test runs the rules on, with every OfficeRef key the rules read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A party's county chair (26 O.S. § 9-115), in Oklahoma County. */
export const COUNTY_CENTRAL_COMMITTEE_CHAIR: FixtureOffice = {
  templateKey: 'county-central-committee-chair',
  officeTypeId: 'party-committee',
  jurisdictionKind: 'party',
  schedule: 'ok_party_county_central_committee',
  trackSet: 'ok_party_no_filing',
  termYears: null,
  staggerGroup: null,
  countyGeoid: '40109',
  partisan: true,
  payAnnualCents: null,
  population: null,
};

/** A member of a party's county central committee (26 O.S. § 2-111), in Oklahoma County. */
export const COUNTY_CENTRAL_COMMITTEE_MEMBER: FixtureOffice = {
  ...COUNTY_CENTRAL_COMMITTEE_CHAIR,
  templateKey: 'county-central-committee-member',
};
