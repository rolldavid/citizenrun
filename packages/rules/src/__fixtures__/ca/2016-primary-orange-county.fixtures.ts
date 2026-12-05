import type { RulesFixture } from '../../types.ts';
import { SUPERIOR_COURT } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'CA',
  source: {
    title:
      'Candidate’s Handbook for the June 7, 2016 Presidential Primary Election, Orange County Registrar of Voters',
    url: 'https://www.ocvote.gov/election-library/docs/Candidate%20Handbook%20for%20the%202016%20Presidential%20Primary%20Election.pdf',
    retrievedOn: '2026-12-02',
    sha256: '2184c63547c7e788780fa89a71a58503fe6d8bfdb10db94c7a9292edc6dd208e',
  },
  contests: [],
  cases: [
    {
      id: 'ca-2016-primary-superior-court-orange',
      office: SUPERIOR_COURT,
      contest: { date: '2016-06-07', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2016-02-01',
          closesOn: '2016-02-10',
          closesTime: '17:00',
        },
      ],
      quote:
        'for the June 7, 2016 2016 Presidential Primary Election Candidate’s Handbook … February 1, 2016 DECLARATION OF INTENTION (JUDICIAL OFFICES OF through THE SUPERIOR COURT ONLY): Dates between which February 10, 2016 candidates for judicial offices of the Superior Court must file a (E-127 – 118) Declaration of Intention to become a candidate for office. § 8023 EXCEPTION: If an incumbent fails to file a Declaration of Intention by February 10, 2016, 5:00 p.m.',
    },
  ],
};
