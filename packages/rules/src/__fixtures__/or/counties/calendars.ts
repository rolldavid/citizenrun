// The Secretary of State's election calendars the counties family's fixtures reproduce, each
// downloaded once and hashed (PIPE-rules-fixtures rule 1): the 2022, 2024 and 2025 calendars, which
// the Elections Division no longer serves at its current-calendar address, as the Wayback Machine
// holds them (D-955), and the 2026 calendar from the Division's own host.
import type { ContestRef, RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

const CALENDAR_URL = 'https://sos.oregon.gov/elections/Documents/current-elections-calendar.pdf';

export const CALENDAR_2022: FixtureSource = {
  title:
    'Oregon Secretary of State, Elections Division, 2022 Elections Calendar (rev. 03/22), web.archive.org capture 20220502142448',
  url: CALENDAR_URL,
  retrievedOn: '2026-12-09',
  sha256: 'bd7bfe86647ddd54981c411b13a861485e6f5a886f9843a25854eb8f44d75fb7',
};

export const CALENDAR_2024: FixtureSource = {
  title:
    'Oregon Secretary of State, Elections Division, 2024 Elections Calendar (rev. 02/24), web.archive.org capture 20240528171523',
  url: CALENDAR_URL,
  retrievedOn: '2026-12-09',
  sha256: '2bc35f8ab14f4433987a0317dcf5db3346915dd901e2aaf581b44041d5cd3c6c',
};

export const CALENDAR_2025: FixtureSource = {
  title:
    'Oregon Secretary of State, Elections Division, 2025 Elections Calendar (rev. 05/2025), web.archive.org capture 20250521105237',
  url: CALENDAR_URL,
  retrievedOn: '2026-12-09',
  sha256: '20eeac25e92927a6d33aa026f0aaff2fdbe6ad180c7d09925aab2b1dbb422430',
};

export const CALENDAR_2026: FixtureSource = {
  title: 'Oregon Secretary of State, Elections Division, 2026 Elections Calendar',
  url: CALENDAR_URL,
  retrievedOn: '2026-12-09',
  sha256: '1584c5871351142450cd5c9217e395e49f8e887217522539412b5301c0f29c75',
};

/** The Democratic and Republican primaries of 2022, 2024 and 2026. */
export const PARTIES: readonly string[] = ['democratic', 'republican'];

/** Each party's primary of the day, in key order, and the general election. */
export function partisanYear(primary: string, general: string): readonly ContestRef[] {
  return [
    ...PARTIES.map((party): ContestRef => ({ date: primary, kind: 'primary', party })),
    { date: general, kind: 'general', party: null },
  ];
}

/** A nonpartisan office decided at the primary when a candidate has a majority (ORS 249.088). */
export function nonpartisanYear(primary: string, general: string): readonly ContestRef[] {
  return [
    { date: primary, kind: 'primary', party: null },
    { date: general, kind: 'general', party: null },
  ];
}
