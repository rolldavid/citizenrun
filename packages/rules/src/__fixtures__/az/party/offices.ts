// The Arizona party office the fixtures run the rules on, with every OfficeRef key the rules read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A party's precinct committeemen in Greenlee County, filed with its elections department. */
export const PRECINCT_COMMITTEEMAN: FixtureOffice = {
  templateKey: 'precinct-committeeman',
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  schedule: 'az_party_primary',
  trackSet: 'az_party_precinct_committee',
  termYears: 2,
  staggerGroup: null,
  countyGeoid: '04011',
  partisan: true,
  payAnnualCents: null,
  population: null,
};
