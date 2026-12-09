// The Secretary of State's election calendars the counties family's fixtures reproduce, each
// downloaded once and hashed (PIPE-rules-fixtures rule 1): the 2022 and 2024 calendars, which the
// office's host no longer serves, as the Wayback Machine holds them (D-955), and the 2026 calendar
// on the office's own archive host. The parties are those whose primary ballots carried county
// offices in the Secretary of State's results for the year.
import type { ContestRef, RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const CALENDAR_2022: FixtureSource = {
  title:
    'Idaho Secretary of State, 2022 Idaho Election Calendar (revised 04/29/2022), web.archive.org capture 20251021024502',
  url: 'https://sos.idaho.gov/elections/publications/2022ElectionCalendar.pdf',
  retrievedOn: '2026-12-07',
  sha256: '51519c17fef9655106af0841da011862c82bf639a8c41bc663440c9fa6d4d4d9',
};

export const CALENDAR_2024: FixtureSource = {
  title:
    'Idaho Secretary of State, 2024 Idaho Election Calendar, web.archive.org capture 20241116003115',
  url: 'https://sos.idaho.gov/elections/publications/2024ElectionCalendar.pdf',
  retrievedOn: '2026-12-07',
  sha256: '06f98a888a025e63948797e11b9c8c4d408ae39ba5ab4e629cd9c1cf86bf246f',
};

export const CALENDAR_2026: FixtureSource = {
  title: 'Idaho Secretary of State, 2026 Election Calendar (revised 08/06/2026)',
  url: 'https://archive.voteidaho.gov/download/2026-election-calendar.pdf',
  retrievedOn: '2026-12-07',
  sha256: 'b99375459dc098005553bae8200d7b72d43d0213fab153ba17360c755f556cc8',
};

/** Constitution, Democratic, Libertarian and Republican primaries in 2022 and 2024. */
export const PARTIES_2022: readonly string[] = [
  'constitution',
  'democratic',
  'libertarian',
  'republican',
];
export const PARTIES_2024: readonly string[] = PARTIES_2022;
/** Democratic, Libertarian and Republican primaries in 2026. */
export const PARTIES_2026: readonly string[] = ['democratic', 'libertarian', 'republican'];

/** Each party's primary of the day, in key order, and the general election. */
export function electedYear(
  primary: string,
  general: string,
  parties: readonly string[],
): readonly ContestRef[] {
  return [
    ...parties.map((party): ContestRef => ({ date: primary, kind: 'primary', party })),
    { date: general, kind: 'general', party: null },
  ];
}
