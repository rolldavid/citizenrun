// The Wyoming party offices the fixtures run the rules on, with every OfficeRef key the part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A party's precinct committeemen in Laramie County, filed with the county clerk (W.S. 22-5-206(b)). */
export const PRECINCT_COMMITTEEMAN: FixtureOffice = {
  templateKey: 'precinct-committeeman',
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  schedule: 'wy_party_primary',
  trackSet: 'wy_party_precinct_committee',
  termYears: 2,
  staggerGroup: null,
  countyGeoid: '56021',
  partisan: true,
  payAnnualCents: null,
  population: null,
};

/** A party's precinct committeewomen in Laramie County (W.S. 22-4-101(b)). */
export const PRECINCT_COMMITTEEWOMAN: FixtureOffice = {
  ...PRECINCT_COMMITTEEMAN,
  templateKey: 'precinct-committeewoman',
};

/** The two offices with the name each case id carries. */
export const OFFICES = [
  ['committeeman', PRECINCT_COMMITTEEMAN],
  ['committeewoman', PRECINCT_COMMITTEEWOMAN],
] as const;
