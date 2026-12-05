// The Secretary of State's official election calendars the counties family's fixtures reproduce,
// each downloaded once and hashed (PIPE-rules-fixtures rule 1), and the contests every partisan
// county primary of those years has. The parties are those of the Board of State Canvassers'
// report on each primary ("Total Voting by Party"); the dates are the calendar's.
import type { ContestRef, RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const CALENDAR_2022: FixtureSource = {
  title: 'Nebraska Secretary of State, 2022 Official Election Calendar',
  url: 'https://sos.nebraska.gov/sites/sos.nebraska.gov/files/doc/elections/2022/2022_Election_Calendar.pdf',
  retrievedOn: '2026-12-04',
  sha256: 'cbcc375c3cc7cbeef89247cf90b6ee58116e500692ef3ef936eba393f2b946d6',
};

export const CALENDAR_2024: FixtureSource = {
  title: 'Nebraska Secretary of State, 2024 Official Election Calendar',
  url: 'https://sos.nebraska.gov/sites/default/files/doc/elections/2024/2024%20Election%20Calendar.pdf',
  retrievedOn: '2026-12-04',
  sha256: '85bbbd02faca66d12c536ef80968b8d29488f7e970a9a0a6b24e29549fbee79a',
};

export const CALENDAR_2026: FixtureSource = {
  title: 'Nebraska Secretary of State, 2026 Official Election Calendar',
  url: 'https://sos.nebraska.gov/sites/default/files/doc/elections/2026/2026_Election_Calendar.pdf',
  retrievedOn: '2026-12-04',
  sha256: 'eaed3cbc0ed98b22335afb280de9fd89f4ec66c2e8892a46c78add3b7ab11dba',
};

/** Republican, Democratic, Libertarian and Legal Marijuana NOW primaries, in key order. */
const PARTIES = ['democratic', 'legal_marijuana_now', 'libertarian', 'republican'] as const;

/** Every primary contest of the day and the general election of the year. */
export function electedYear(primary: string, general: string): readonly ContestRef[] {
  return [
    ...PARTIES.map((party): ContestRef => ({ date: primary, kind: 'primary', party })),
    { date: general, kind: 'general', party: null },
  ];
}
