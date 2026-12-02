// The Illinois party offices the fixtures run the rules on, with every OfficeRef key the rules read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** Cook County's ward and township committeepersons, filed with the county clerk (10 ILCS 5/7-12(5)). */
export const WARD_OR_TOWNSHIP_COMMITTEEPERSON: FixtureOffice = {
  templateKey: 'ward-or-township-committeeperson',
  officeTypeId: 'party-committee',
  jurisdictionKind: 'party',
  schedule: 'il_party_ward_township',
  trackSet: 'il_precinct_committee',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: '17031',
  partisan: true,
  payAnnualCents: null,
  population: null,
};
