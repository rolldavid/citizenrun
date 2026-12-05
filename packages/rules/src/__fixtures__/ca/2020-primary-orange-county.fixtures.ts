import type { RulesFixture } from '../../types.ts';
import { SUPERIOR_COURT } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'CA',
  source: {
    title:
      'Candidate’s Handbook for the March 3, 2020 Presidential Primary Election, Orange County Registrar of Voters',
    url: 'https://www.ocvote.gov/election-library/docs/Candidate%20Handbook%20for%20the%202020%20Presidential%20Primary%20Election.pdf',
    retrievedOn: '2026-12-02',
    sha256: '7e41addfa2a24a3e224c8726383316fe79d5fac2e33126ea8c7da125b92b111a',
  },
  contests: [],
  cases: [
    {
      id: 'ca-2020-primary-superior-court-orange',
      office: SUPERIOR_COURT,
      contest: { date: '2020-03-03', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2019-10-28',
          closesOn: '2019-11-06',
          closesTime: '17:00',
        },
      ],
      quote:
        'for the March 3, 2020 Presidential Primary Election Candidate’s Handbook … October 28, 2019 DECLARATION OF INTENTION (JUDICIAL OFFICES OF through THE SUPERIOR COURT ONLY): Dates between which November 6, 2019 candidates for judicial offices of the Superior Court must file a (E-127 – 118) Declaration of Intention to become a candidate for office. § 8023 … EXCEPTION: If an incumbent fails to file a Declaration of Intention by November 6, 2019, 5:00 p.m.',
    },
  ],
};
