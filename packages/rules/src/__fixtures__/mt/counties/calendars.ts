// The Secretary of State's primary and general election calendars the counties family's fixtures
// reproduce, as the Beaverhead County election administrator publishes them on the county's own
// host (the Secretary of State's host answers automated requests with a challenge), each downloaded
// once and hashed (PIPE-rules-fixtures rule 1), and the contests of each even year's offices. The
// parties are those whose primary ballots Yellowstone County's election office reports for the year.
import type { ContestRef, RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const CALENDAR_2022: FixtureSource = {
  title:
    'Montana Secretary of State, 2022 Primary and General Election Calendar (updated 12/01/2021), as published by Beaverhead County',
  url: 'https://beaverheadcountymt.gov/wp-content/uploads/2022/05/2022PrimaryAndGeneralElectionCalendar_20211201_1.pdf',
  retrievedOn: '2026-12-07',
  sha256: 'a29a94f1397f011145a2700f173c1e386fcd0870c8dc2bbcae13c38895dbd416',
};

export const CALENDAR_2024: FixtureSource = {
  title:
    'Montana Secretary of State, 2024 Primary and General Election Calendar (updated October 25, 2023), as published by Beaverhead County',
  url: 'https://beaverheadcountymt.gov/wp-content/uploads/2024/09/2024PrimaryGeneralElectionCalendarRevised.pdf',
  retrievedOn: '2026-12-07',
  sha256: '731c30d60a22e82767c120ef3c23bbfcc94d56be33932d35d246f863cbbaca16',
};

export const CALENDAR_2026: FixtureSource = {
  title:
    'Montana Secretary of State, 2026 Primary and General Election Calendar (updated October 2025), as published by Beaverhead County',
  url: 'https://beaverheadcountymt.gov/wp-content/uploads/2026/02/2026FederalElectionCalendar.pdf',
  retrievedOn: '2026-12-07',
  sha256: 'b56fc20893431c027a9f8a4a295a8281db021020f43816ed8d4d6d36f6aa0a7b',
};

/** Democratic, Libertarian and Republican primary ballots in 2022. */
export const PARTIES_2022: readonly string[] = ['democratic', 'libertarian', 'republican'];
/** Democratic, Green and Republican primary ballots in 2024. */
export const PARTIES_2024: readonly string[] = ['democratic', 'green', 'republican'];
/** Democratic and Republican primaries in 2026; another party's is not known yet. */
export const PARTIES_2026: readonly string[] = ['democratic', 'republican'];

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
