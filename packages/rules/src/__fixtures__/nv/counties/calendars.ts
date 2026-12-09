// The Clark County Election Department's calendars of important dates the counties family's
// fixtures reproduce, each downloaded once and hashed (PIPE-rules-fixtures rule 1): the 2022 and
// 2024 calendars, whose hosts no longer answer, as the Wayback Machine holds them (D-955), and the
// 2026 calendar on the county's own host. The Secretary of State's host answers automated requests
// with a challenge page and is not read. Each calendar prints the statewide non-judicial filing
// period (NRS 293.177), the withdrawal deadline (NRS 293.202) and the election days.
import type { ContestRef, RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const CALENDAR_2022: FixtureSource = {
  title:
    'Clark County, NV, Election Department, Important Dates, 2022 Federal/State/County/Municipal Elections (2022-DATES, 1/4/2023), web.archive.org capture 20230814223213',
  url: 'https://files.clarkcountynv.gov/Election%20Department/2022/2022-Dates.pdf',
  retrievedOn: '2026-12-08',
  sha256: 'f2500ccd7b9955e120f015c93ac5d74f6c037b2e04c9c85184011f04258c9331',
};

export const CALENDAR_2024: FixtureSource = {
  title:
    'Clark County, NV, Election Department, Important Dates for the 2024 Elections (2024-Dates, 12/20/2023), web.archive.org capture 20240208045823',
  url: 'https://webfiles.clarkcountynv.gov/Election%20Department/2024/2024-Dates.pdf',
  retrievedOn: '2026-12-08',
  sha256: '2dfbcb60c6037491f73454201f55de494b2c5af24a1bccbf07b99c643ce0d05a',
};

export const CALENDAR_2026: FixtureSource = {
  title:
    'Clark County, NV, Election Department, Key Important Dates for the 2026 Elections (updated 11/26/2025)',
  url: 'https://www.clarkcountynv.gov/adobe/assets/urn:aaid:aem:a5950eb8-cb6d-404e-a533-b4856da8aa86/original/as/2026-dates.pdf',
  retrievedOn: '2026-12-08',
  sha256: '5bbe25913dc4b71c6f2ec05f98fcc042a454fdc551b960c7555700293b5d2334',
};

/** The major parties with primaries in 2022, 2024 and 2026: Democratic and Republican. */
export const PARTIES: readonly string[] = ['democratic', 'republican'];

/** Each party's primary of the day, in key order, and the general election. */
export function partisanYear(primary: string, general: string): readonly ContestRef[] {
  return [
    ...PARTIES.map((party): ContestRef => ({ date: primary, kind: 'primary', party })),
    { date: general, kind: 'general', party: null },
  ];
}

/** The nonpartisan primary of the day and the general election. */
export function nonpartisanYear(primary: string, general: string): readonly ContestRef[] {
  return [
    { date: primary, kind: 'primary', party: null },
    { date: general, kind: 'general', party: null },
  ];
}
