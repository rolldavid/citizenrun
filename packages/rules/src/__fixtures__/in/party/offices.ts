// The Indiana party offices the party family's fixtures run the rules on, with every OfficeRef key
// the part reads, and the Election Division calendars the fixtures reproduce.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];
export type FixtureSource = RulesFixture['source'];

/** Lake County's Democratic precinct committeemen; Lake County (18089) is on Central time. */
export const DEMOCRATIC_PRECINCT_COMMITTEEMAN: FixtureOffice = {
  templateKey: 'democratic-precinct-committeeman',
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  schedule: 'in_party_democratic_precinct_committee',
  trackSet: 'in_party_precinct_committee',
  termYears: null,
  staggerGroup: null,
  countyGeoid: '18089',
  partisan: true,
  payAnnualCents: null,
  population: null,
};

/** Marion County's Republican precinct committeemen; Marion County (18097) is on Eastern time. */
export const REPUBLICAN_PRECINCT_COMMITTEEMAN: FixtureOffice = {
  templateKey: 'republican-precinct-committeeman',
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  schedule: 'in_party_republican_precinct_committee',
  trackSet: 'in_party_precinct_committee',
  termYears: null,
  staggerGroup: null,
  countyGeoid: '18097',
  partisan: true,
  payAnnualCents: null,
  population: null,
};

export const CALENDAR_2022: FixtureSource = {
  title: "Indiana Election Division, 2022 Indiana Election Calendar: Election Administrator's Edition",
  url: 'https://www.in.gov/sos/elections/files/2022-Election-Calendar-Election-Administrators-Edition.FINAL.pdf',
  retrievedOn: '2026-12-07',
  sha256: '5c433a536b5330ddbddb1b5ac2e83b810b760c229db030cccf66504e9be0788e',
};

export const CALENDAR_2024: FixtureSource = {
  title: "Indiana Election Division, 2024 Indiana Election Calendar: Election Administrator's Edition",
  url: 'https://www.in.gov/sos/elections/files/2024-Election-Calendar-Election-Administrators-Edition.FINAL.pdf',
  retrievedOn: '2026-12-07',
  sha256: 'fbcf5da31c243e945d38bd7d7b65d8fe01d8dbb0aea8c18d517c285cc50c3245',
};

export const CALENDAR_2026: FixtureSource = {
  title:
    "Indiana Election Division, 2026 Indiana Election Calendar: Election Administrator's Edition (revised March 2026)",
  url: 'https://www.in.gov/sos/elections/files/2026-Election-Calendar-Election-Administrators-Edition-Revised-March-2026.pdf',
  retrievedOn: '2026-12-07',
  sha256: 'a506611a7081586a836034f5578ed58cb0226a0a4c043390138cc16ab1ef882b',
};
