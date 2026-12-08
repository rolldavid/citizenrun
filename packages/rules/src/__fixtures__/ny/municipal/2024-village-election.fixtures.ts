// The Tompkins County Board of Elections' political calendar for the village elections of March 19,
// 2024: the election and the independent nominating petition dates.
import type { RulesFixture } from '../../../types.ts';
import { villageFixtureParts } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NY',
  source: {
    title: 'Tompkins County Board of Elections: Political Calendar, Village Elections, Tuesday, March 19, 2024',
    url: 'https://tompkinscountyny.gov/files/assets/county/v/1/board-of-elections/documents/calendars/2024-march-village-election.pdf',
    retrievedOn: '2026-12-07',
    sha256: '13822f75dac4058b6ee32492b3a4620d2f11b4d3c5990a52c193c6bc2a90c50b',
  },
  ...villageFixtureParts(
    2024,
    {
      election: '2024-03-19',
      signing: '2024-01-02',
      opens: '2024-02-06',
      closes: '2024-02-13',
    },
    {
      election: 'Mar. 19 Election Day. Polls open Noon to 9 p.m.',
      petitions:
        'Jan. 2, 2024 First day to sign independent nominating petitions. Feb. 6- 13 Dates for filing independent nominating petitions',
    },
  ),
};
