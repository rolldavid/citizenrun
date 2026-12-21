// The Secretary of State's election calendars and its precinct application form, each downloaded
// once from the Secretary of State's host and hashed (PIPE-rules-fixtures rule 1). The calendars
// give the primary's date (W.S. 22-2-104) and the application window of 22-5-209, in which a
// precinct committeeman or committeewoman files the application for election by party primary
// (22-5-204); the form states the 2026 window for those seats alone.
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

export const PRECINCT_APPLICATION_2026: FixtureSource = {
  title:
    'Wyoming Secretary of State, Precinct Committeemen and Precinct Committeewomen Application for Election by Party Primary (8/2025)',
  url: 'https://sos.wyo.gov/Forms/Elections/Apps/Precinct_Person_Application_by_Party_Primary.pdf',
  retrievedOn: '2026-12-15',
  sha256: '25b1b960c3ffccfc4fd2717b258b8679946a054d4d2773806b56bc89cc32bec8',
};
