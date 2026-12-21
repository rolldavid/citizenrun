// The Connecticut party office the party family's fixtures run the rules on, with every OfficeRef
// key the part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

/** The Capitol Planning Region's town committee members (Connecticut has no county government). */
export const TOWN_COMMITTEE_MEMBER: FixtureOffice = {
  templateKey: 'town-committee-member',
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  schedule: 'ct_party_town_committee',
  trackSet: 'ct_party_town_committee',
  termYears: null,
  staggerGroup: null,
  countyGeoid: '09110',
  partisan: true,
  payAnnualCents: null,
  population: null,
};
