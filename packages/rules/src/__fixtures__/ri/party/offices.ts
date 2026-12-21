// The Rhode Island party office the party family's fixtures run the rules on, with every OfficeRef
// key the part reads, as data/templates/ri/party.yaml writes it. Not a fixture file; the fixtures
// import it.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

/** Providence County's ward and town committee members (Rhode Island has no county government). */
export const WARD_TOWN_COMMITTEE_MEMBER: FixtureOffice = {
  templateKey: 'ward-town-committee-member',
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  schedule: 'ri_party_committee',
  trackSet: 'ri_party_committee',
  termYears: null,
  staggerGroup: null,
  countyGeoid: '44007',
  partisan: true,
  payAnnualCents: null,
  population: null,
};
