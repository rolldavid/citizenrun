// The Tompkins County Board of Elections' political calendar for the village elections of March 18,
// 2025: the election and the independent nominating petition dates.
import type { RulesFixture } from '../../../types.ts';
import { villageFixtureParts } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NY',
  source: {
    title: 'Tompkins County Board of Elections: Political Calendar, Village Elections, Tuesday, March 18, 2025',
    url: 'https://tompkinscountyny.gov/files/assets/county/v/1/board-of-elections/documents/calendars/2025-march-village-election.pdf',
    retrievedOn: '2026-12-07',
    sha256: '9478b3cf58d3bc707814e92412add693e5d467514593466baf9fe069178f21a8',
  },
  ...villageFixtureParts(
    2025,
    {
      election: '2025-03-18',
      signing: '2024-12-31',
      opens: '2025-02-04',
      closes: '2025-02-11',
    },
    {
      election: 'Mar. 18 Election Day. Polls open Noon to 9 p.m.',
      petitions:
        'Dec 31, 2024 First day to sign independent nominating petitions. Feb. 4- 11 Dates for filing independent nominating petitions',
    },
  ),
};
