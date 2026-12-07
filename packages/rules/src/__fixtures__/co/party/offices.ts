// The Colorado party offices the family test runs the rules on, with every OfficeRef key the rules read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A precinct committeeperson elected at a party's precinct caucus (C.R.S. 1-3-102), in Denver. */
export const PRECINCT_COMMITTEEPERSON: FixtureOffice = {
  templateKey: 'precinct-committeeperson',
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  schedule: 'co_party_caucus',
  trackSet: 'co_party_no_filing',
  termYears: 2,
  staggerGroup: null,
  countyGeoid: '08031',
  partisan: true,
  payAnnualCents: null,
  population: null,
};

/** A delegate to the county assembly elected at the same caucus, in Denver. */
export const COUNTY_ASSEMBLY_DELEGATE: FixtureOffice = {
  ...PRECINCT_COMMITTEEPERSON,
  templateKey: 'county-assembly-delegate',
  termYears: null,
};
