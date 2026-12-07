// The 2022 elections of a justice of the peace, as Beaverhead County's election office publishes them (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { BEAVERHEAD_2022_URL, JUSTICE_OF_THE_PEACE_BEAVERHEAD } from './offices.ts';

const DATES =
  'Primary Election: June 7, 2022 General Election: November 8, 2022 First Day to File: January 13th, 2022 Last Day to File: March 14th, 2022 at 5:00pm';

export const fixture: RulesFixture = {
  state: 'MT',
  source: {
    title: 'Beaverhead County Election Office, 2022 Candidate Filing Information',
    url: BEAVERHEAD_2022_URL,
    retrievedOn: '2026-12-07',
    sha256: 'cfc968aa536eccbdba311ea7a8f9f1e23b07c2d7a1916cf9245855775951c339',
  },
  contests: [
    {
      id: 'mt-2022-justice-of-the-peace',
      office: JUSTICE_OF_THE_PEACE_BEAVERHEAD,
      year: 2022,
      expect: [
        { date: '2022-06-07', kind: 'primary', party: null },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote: `${DATES} … JUSTICE OF THE PEACE 4 Year Term`,
    },
  ],
  cases: [
    {
      id: 'mt-2022-justice-of-the-peace-filing',
      office: JUSTICE_OF_THE_PEACE_BEAVERHEAD,
      contest: { date: '2022-06-07', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2022-01-13',
          closesOn: '2022-03-14',
          closesTime: '17:00',
        },
      ],
      quote: DATES,
    },
  ],
};
