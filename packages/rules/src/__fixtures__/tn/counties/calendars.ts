// The county election commissions' published calendars the counties family's fixtures reproduce,
// each downloaded once and hashed (PIPE-rules-fixtures rule 1), and the contests of a county office
// in an election year: the county primary of each statewide political party and the regular August
// election.
import type { ContestRef, RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const JEFFERSON_2022: FixtureSource = {
  title: 'Jefferson County, Tennessee, 2022 Election Schedule',
  url: 'https://jeffersoncountytn.gov/wp-content/uploads/2021/04/2022-Election-Deadline-Schedule.pdf',
  retrievedOn: '2026-12-04',
  sha256: 'e486cf9a229e36c962f489986de23c125bc4d6da293c54c9bd74ee8365b05c1d',
};

export const GREENE_2024: FixtureSource = {
  title: 'Greene County Election Commission, Key Dates for the 2024 Election Cycle',
  url: 'https://www.greenecountytngov.com/wp-content/uploads/2023/08/2024-Key-Dates.pdf',
  retrievedOn: '2026-12-04',
  sha256: 'ca6227a2c4d997a67a852d33c1e38835b99d99036abe99b97d97517904cb1e37',
};

export const GREENE_2026: FixtureSource = {
  title: 'Greene County Election Commission, Key Dates for the 2026 Election Cycle',
  url: 'https://www.greenecountytngov.com/wp-content/uploads/2025/07/Key-Dates-2026_0.pdf',
  retrievedOn: '2026-12-04',
  sha256: 'da71bab1f2fa547025aa7f9adb6160a4637c140b1061652043762f35080bd97c',
};

/** The Democratic and Republican county primaries of the day and the August election. */
export function electedYear(primary: string, august: string): readonly ContestRef[] {
  return [
    { date: primary, kind: 'primary', party: 'democratic' },
    { date: primary, kind: 'primary', party: 'republican' },
    { date: august, kind: 'general', party: null },
  ];
}
