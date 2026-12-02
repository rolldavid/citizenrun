import type { RulesFixture } from '../../types.ts';
import { SUPERIOR_COURT } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'CA',
  source: {
    title:
      'Candidate’s Handbook for the June 5, 2018 Statewide Direct Primary Election, Orange County Registrar of Voters',
    url: 'https://www.ocvote.gov/election-library/docs/Candidate%20Handbook%20for%20the%202018%20Primary%20Election.pdf',
    retrievedOn: '2026-12-02',
    sha256: '4303f63a51819e37eb8e133e75adc746cefed4bb3a59482388d79bf3bc838a9b',
  },
  contests: [],
  cases: [
    {
      id: 'ca-2018-primary-superior-court-orange',
      office: SUPERIOR_COURT,
      contest: { date: '2018-06-05', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2018-01-29',
          closesOn: '2018-02-07',
          closesTime: '17:00',
        },
      ],
      quote:
        'for the June 5, 2018 Statewide Direct Primary Election Candidate’s Handbook … January 29, 2018 DECLARATION OF INTENTION (JUDICIAL OFFICES OF through THE SUPERIOR COURT ONLY): Dates between which February 7, 2018 candidates for judicial offices of the Superior Court must file a (E-127 – 118) Declaration of Intention to become a candidate for office. § 8023 EXCEPTION: If an incumbent fails to file a Declaration of Intention by February 7, 2018, 5:00 p.m.',
    },
  ],
};
