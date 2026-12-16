// The North Dakota party office the family test runs the rules on, with every OfficeRef key the rules read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/**
 * A precinct committeeman elected at a legislative district party's caucus (N.D.C.C. 16.1-03-03),
 * in Burleigh County.
 */
export const PRECINCT_COMMITTEEMAN: FixtureOffice = {
  templateKey: 'precinct-committeeman',
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  schedule: 'nd_party_caucus',
  trackSet: 'nd_party_no_filing',
  termYears: 2,
  staggerGroup: null,
  countyGeoid: '38015',
  partisan: true,
  payAnnualCents: null,
  population: null,
};
