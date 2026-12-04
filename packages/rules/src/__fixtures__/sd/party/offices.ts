// The South Dakota party offices the fixtures run the rules on, with every OfficeRef key the rules read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A party's precinct committee seats in Minnehaha County, filed with the county auditor (SDCL 12-5-4). */
export const PRECINCT_COMMITTEE_MEMBER: FixtureOffice = {
  templateKey: 'precinct-committee-member',
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  schedule: 'sd_party_primary',
  trackSet: 'sd_party_precinct_committee',
  termYears: 2,
  staggerGroup: null,
  countyGeoid: '46099',
  partisan: true,
  payAnnualCents: null,
  population: null,
};

/** A party's delegates to the state convention from Minnehaha County, by nominating petition (SDCL 12-6-4). */
export const CONVENTION_DELEGATE: FixtureOffice = {
  templateKey: 'state-convention-delegate',
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  schedule: 'sd_party_primary',
  trackSet: 'sd_party_convention_delegate',
  termYears: null,
  staggerGroup: null,
  countyGeoid: '46099',
  partisan: true,
  payAnnualCents: null,
  population: null,
};
