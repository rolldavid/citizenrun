// The South Dakota party office the fixtures run the rules on, with every OfficeRef key the rules read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A party's precinct committeeman in Minnehaha County, filed with the county auditor (SDCL 12-5-4). */
export const PRECINCT_COMMITTEEMAN: FixtureOffice = {
  templateKey: 'precinct-committeeman',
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
