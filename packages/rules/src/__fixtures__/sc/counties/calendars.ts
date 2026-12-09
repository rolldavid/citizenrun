// The State Election Commission's published election calendars the counties family's fixtures
// reproduce, each downloaded once and hashed (PIPE-rules-fixtures rule 1), and the contests of a
// county office in a general election year: the Democratic and Republican primaries on the second
// Tuesday in June, their runoffs two weeks later and the November general election.
import type { ContestRef, RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const SEC_2020: FixtureSource = {
  title: 'South Carolina State Election Commission, 2020 Election Calendar',
  url: 'https://scvotes.gov/wp-content/uploads/2022/07/2020-Election-Calendar-scVOTES-2020-09-21.pdf',
  retrievedOn: '2026-12-08',
  sha256: 'b9397868d038dd50047438a869503c88b669693b6c5fd02cfade88817df0f55e',
};

export const SEC_2022: FixtureSource = {
  title: 'South Carolina State Election Commission, 2022 Election Calendar',
  url: 'https://scvotes.gov/wp-content/uploads/2022/10/2022-Election-Calendar-scVOTES-2022-10-21.pdf',
  retrievedOn: '2026-12-08',
  sha256: '793d54f58ca8667b4bbe7820bbebe442b397774d2a79b9c67736a551551d3ec7',
};

export const SEC_2024: FixtureSource = {
  title: 'South Carolina State Election Commission, 2024 Election Calendar',
  url: 'https://scvotes.gov/wp-content/uploads/2024/11/2024-Election-Calendar-scVOTES-2024-11-15.pdf',
  retrievedOn: '2026-12-08',
  sha256: 'ee0136d0e42fff988acbabaeaf9f8e670ffb04655319cc244384bf5c402895c2',
};

export const SEC_2026: FixtureSource = {
  title: 'South Carolina State Election Commission, 2026 Election Calendar',
  url: 'https://scvotes.gov/wp-content/uploads/2026/11/2026-11-4-Election-Calendar-Draft-scVOTES_.pdf',
  retrievedOn: '2026-12-08',
  sha256: '6ae36bc7c1d02f4c0e9ec9dacf8c32d546204930b6a5119117adb6ddca3b4955',
};

/** The primaries of both parties, their runoffs and the general election of one year. */
export function electionYear(
  primary: string,
  runoff: string,
  general: string,
): readonly ContestRef[] {
  return [
    { date: primary, kind: 'primary', party: 'democratic' },
    { date: primary, kind: 'primary', party: 'republican' },
    { date: runoff, kind: 'primary_runoff', party: 'democratic' },
    { date: runoff, kind: 'primary_runoff', party: 'republican' },
    { date: general, kind: 'general', party: null },
  ];
}
