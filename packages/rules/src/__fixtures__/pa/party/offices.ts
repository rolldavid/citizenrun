// The Pennsylvania party offices the fixtures run the rules on, with every OfficeRef key the rules read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A party's members of the State committee elected in Beaver County, filed with the Secretary. */
export const STATE_COMMITTEE_MEMBER: FixtureOffice = {
  templateKey: 'state-committee-member',
  officeTypeId: 'party-committee',
  jurisdictionKind: 'party',
  schedule: 'pa_party_state_committee',
  trackSet: 'pa_party_state_committee',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: '42007',
  partisan: true,
  payAnnualCents: null,
  population: null,
};

/** A party's county committee members in Beaver County, filed with the county board of elections. */
export const COUNTY_COMMITTEE_MEMBER: FixtureOffice = {
  templateKey: 'county-committee-member',
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  schedule: 'pa_party_county_committee',
  trackSet: 'pa_party_county_committee',
  termYears: null,
  staggerGroup: null,
  countyGeoid: '42007',
  partisan: true,
  payAnnualCents: null,
  population: null,
};
