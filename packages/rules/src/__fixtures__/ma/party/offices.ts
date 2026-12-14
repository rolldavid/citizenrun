// The Massachusetts party office the party family's fixtures run the rules on, with every OfficeRef
// key the part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

/** Middlesex County's ward and town committee members (Middlesex has no county government). */
export const WARD_TOWN_COMMITTEE_MEMBER: FixtureOffice = {
  templateKey: 'ward-town-committee-member',
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  schedule: 'ma_party_presidential_primary',
  trackSet: 'ma_party_ward_town_committee',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: '25017',
  partisan: true,
  payAnnualCents: null,
  population: null,
};




