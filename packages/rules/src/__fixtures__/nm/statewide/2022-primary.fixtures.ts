// The 2022 primary's filing day for the offices other than the statewide and federal ones (NMSA 1978,
// § 1-8-26(B)), from the Bernalillo County Clerk's notice of 7 March 2022 (web.archive.org capture
// 20221208102522; the clerk's host refuses the pipeline). The notice confirms the second Tuesday of
// March, 8 March 2022, after the 2021 redistricting. It names no party, so no contest is fixtured.
import type { RulesFixture } from '../../../types.ts';
import { REPRESENTATIVE } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title:
      'Bernalillo County Clerk: Updated Candidate Filing Day for the June 7, 2022 Primary Election (web.archive.org capture 20221208102522)',
    url: 'https://www.berncoclerk.gov/2022/03/07/updated-candidate-filing-day-for-the-june-7-2022-primary-election/',
    retrievedOn: '2026-12-08',
    sha256: '2079df09eda72eb62efeff04abb723b993615722c0e2352b1bcd25f3b0b05785',
  },
  contests: [],
  cases: [
    {
      id: 'nm-2022-primary-house-filing-day',
      office: REPRESENTATIVE,
      contest: { date: '2022-06-07', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2022-03-08',
          closesOn: '2022-03-08',
          closesTime: '17:00',
          petitionDue: '2022-03-08',
        },
      ],
      quote:
        'Candidate filing day for non-statewide and non-federal candidates will be Tuesday, March 8 between 9 a.m. and 5 p.m.',
    },
  ],
};
