// The South Carolina party offices the family test runs the rules on, with every OfficeRef key the rules read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A party's county chairman (S.C. Code § 7-9-80), in Greenville County. */
export const COUNTY_CHAIRMAN: FixtureOffice = {
  templateKey: 'county-chairman',
  officeTypeId: 'party-committee',
  jurisdictionKind: 'party',
  schedule: 'sc_party_county_convention',
  trackSet: 'sc_party_no_filing',
  termYears: null,
  staggerGroup: null,
  countyGeoid: '45045',
  partisan: true,
  payAnnualCents: null,
  population: null,
};

/** A member of a party's state committee from the county (§§ 7-9-80, 7-9-90), in Allendale County. */
export const STATE_COMMITTEE_MEMBER: FixtureOffice = {
  templateKey: 'state-committee-member',
  officeTypeId: 'party-committee',
  jurisdictionKind: 'party',
  schedule: 'sc_party_county_convention',
  trackSet: 'sc_party_no_filing',
  termYears: 2,
  staggerGroup: null,
  countyGeoid: '45005',
  partisan: true,
  payAnnualCents: null,
  population: null,
};
