// The Montana party offices the fixtures run the rules on, with every OfficeRef key the rules read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A party's male precinct committee representative in Lincoln County, filed with the county election administrator (MCA 13-10-201(2)(b)). */
export const PRECINCT_COMMITTEE_MALE: FixtureOffice = {
  templateKey: 'precinct-committee-male',
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  schedule: 'mt_party_primary',
  trackSet: 'mt_party_precinct_committee',
  termYears: 2,
  staggerGroup: null,
  countyGeoid: '30053',
  partisan: true,
  payAnnualCents: null,
  population: null,
};

/** A party's female precinct committee representative in Lincoln County (MCA 13-38-201(1)). */
export const PRECINCT_COMMITTEE_FEMALE: FixtureOffice = {
  ...PRECINCT_COMMITTEE_MALE,
  templateKey: 'precinct-committee-female',
};
