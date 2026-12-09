// The Oregon party office the fixtures run the rules on, with every OfficeRef key the rules read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A party's precinct committeepersons in Columbia County, filed with the county elections official (ORS 249.035(2)). */
export const PRECINCT_COMMITTEEPERSON: FixtureOffice = {
  templateKey: 'precinct-committeeperson',
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  schedule: 'or_party_primary',
  trackSet: 'or_party_precinct_committee',
  termYears: 2,
  staggerGroup: null,
  countyGeoid: '41009',
  partisan: true,
  payAnnualCents: null,
  population: null,
};
