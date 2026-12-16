// The documents the municipal family's fixtures reproduce, each downloaded once from its
// government's own host and hashed (PIPE-rules-fixtures rule 1): the municipal filing periods of
// W.S. 22-23-302 as the cities of Cheyenne and Laramie published them, and the Secretary of State's
// election calendars for the May town elections of 22-23-202(a)(iii).
import type { RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const CHEYENNE_2022: FixtureSource = {
  title: 'City of Cheyenne, City Clerk: 2022 Candidate Filings',
  url: 'https://www.cheyennecity.org/Your-Government/Departments/City-Clerk/Municipal-Elections/2022-Candidate-Filings',
  retrievedOn: '2026-12-15',
  sha256: '64206b1af3e269ae1e490a649573ebb33576beb0ef1a715fcc9c916a7dee6061',
};

export const LARAMIE_2024: FixtureSource = {
  title: 'City of Laramie, 2024 Municipal Elections Guide',
  url: 'https://cityoflaramie.org/DocumentCenter/View/29003',
  retrievedOn: '2026-12-15',
  sha256: '127fe404e6c0f6ba0564e45a7ea4d281b08f88f0dc63a6c68eb8efaa1b120227',
};

/** The file keeps its 2024 name; the City of Cheyenne publishes its 2026 guide at this address. */
export const CHEYENNE_2026: FixtureSource = {
  title: 'City of Cheyenne, 2026 Municipal Election Guide for City Council Candidates',
  url: 'https://cheyennecity.org/files/sharedassets/public/v/1/departments/city-clerk/municipal-election/2024-primary-general-candidate-packet.pdf',
  retrievedOn: '2026-12-15',
  sha256: 'a33518f772ecb34d0c5665fa9be723559ea092eeb6f0f9bbafcb7ad82b8b82b9',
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
