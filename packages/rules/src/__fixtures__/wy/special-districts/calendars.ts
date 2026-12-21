// The Secretary of State's election calendars, each downloaded once from the Secretary of State's
// host and hashed (PIPE-rules-fixtures rule 1). Each gives the general election's date, on which a
// senior citizen service district elects its trustees (W.S. 18-15-105(b), 18-15-106(f)).
import type { RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const CALENDAR_2020: FixtureSource = {
  title: 'Wyoming Secretary of State, 2019 – 2020 Election Calendar',
  url: 'https://sos.wyo.gov/Elections/Docs/2020/2020_Election_Calendar.pdf',
  retrievedOn: '2026-12-15',
  sha256: 'c5b235939e51ca890cd257d56db59d9d127b54fd22c427ccad2e889fb6163066',
};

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
