// The documents of Wyoming's school and education family's fixtures, each downloaded once from its
// official host and hashed (PIPE-rules-fixtures rule 1): the Secretary of State's election calendars,
// which give the school board and college trustee filing period (W.S. 22-22-202) and, in the
// gubernatorial years, the primary's filing period (22-5-209) and the independent candidates'
// deadline (22-5-307); and the Election Code as the Legislature publishes it, for the statute cases
// of a year no calendar publishes yet (D-967, D-969).
import type { RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const CALENDAR_2022: FixtureSource = {
  title: 'Wyoming Secretary of State, 2022 – 2023 Election Calendar',
  url: 'https://sos.wyo.gov/Elections/Docs/2022/2022_Election_Calendar.pdf',
  retrievedOn: '2026-12-15',
  sha256: '4af29eb4def6116756b3fc1b19c87a39ed55279aaf54b68282b60edd1b15d3bd',
};

export const CALENDAR_2024: FixtureSource = {
  title: 'Wyoming Secretary of State, Election Calendar (January 2023 to the 2024 elections)',
  url: 'https://sos.wyo.gov/Elections/Docs/2024/2024_Election_Calendar.pdf',
  retrievedOn: '2026-12-15',
  sha256: 'd778b87885904f74f95994467abdeb05cc9eca60208b8612b78f531906a304e7',
};

export const CALENDAR_2026: FixtureSource = {
  title: 'Wyoming Secretary of State, 2025-2026 Election Calendar',
  url: 'https://sos.wyo.gov/Elections/Docs/2026/2026_Election_Calendar.pdf',
  retrievedOn: '2026-12-15',
  sha256: '4f9539dbe25c844ec85bce3c9555865e94571aa0ef7d1a834299638c9709a818',
};

export const ELECTION_CODE: FixtureSource = {
  title: 'Wyoming Statutes, Title 22 (Elections), as published by the Wyoming Legislature',
  url: 'https://wyoleg.gov/statutes/compress/title22.pdf',
  retrievedOn: '2026-12-15',
  sha256: 'a7d73bc40f51c3f285d0de2477a441730c08662fc842c3fde720d4baa7eb48a9',
};
