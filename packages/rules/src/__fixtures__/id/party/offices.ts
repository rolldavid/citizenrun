// The Idaho party office the fixtures run the rules on, with every OfficeRef key the rules read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A party's precinct committeeman in Bingham County, filed with the county clerk (Idaho Code § 34-624(3)). */
export const PRECINCT_COMMITTEEMAN: FixtureOffice = {
  templateKey: 'precinct-committeeman',
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  schedule: 'id_party_primary',
  trackSet: 'id_party_precinct_committee',
  termYears: 2,
  staggerGroup: null,
  countyGeoid: '16011',
  partisan: true,
  payAnnualCents: null,
  population: null,
};
