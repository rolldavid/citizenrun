// The Minnesota party offices the family test runs the rules on, with every OfficeRef key the rules read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A precinct chair elected at a major party's precinct caucus (Minn. Stat. 202A.14), in Hennepin County. */
export const PRECINCT_CHAIR: FixtureOffice = {
  templateKey: 'precinct-chair',
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  schedule: 'mn_party_precinct_caucus',
  trackSet: 'mn_party_no_filing',
  termYears: null,
  staggerGroup: null,
  countyGeoid: '27053',
  partisan: true,
  payAnnualCents: null,
  population: null,
};

/** A delegate to a county or district convention elected at the same caucus, in Hennepin County. */
export const CONVENTION_DELEGATE: FixtureOffice = {
  ...PRECINCT_CHAIR,
  templateKey: 'convention-delegate',
};
