// The Indiana Election Division's published election calendars the counties family's fixtures
// reproduce, each downloaded once and hashed (PIPE-rules-fixtures rule 1), and the contests of a
// county office in an election year: the primary of each major party and the general election.
import type { ContestRef, RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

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

/** The Democratic and Republican primaries of the day and the general election. */
export function electedYear(primary: string, general: string): readonly ContestRef[] {
  return [
    { date: primary, kind: 'primary', party: 'democratic' },
    { date: primary, kind: 'primary', party: 'republican' },
    { date: general, kind: 'general', party: null },
  ];
}
