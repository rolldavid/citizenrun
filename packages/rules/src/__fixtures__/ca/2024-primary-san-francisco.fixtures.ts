import type { RulesFixture } from '../../types.ts';
import { SUPERIOR_COURT } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'CA',
  source: {
    title:
      'Candidate Guide, Superior Court Judge, March 5, 2024, Presidential Primary Election, San Francisco Department of Elections',
    url: 'https://sf.gov/sites/default/files/2023-05/Guide_SuperiorCourtJudge_03052024.pdf',
    retrievedOn: '2026-12-02',
    sha256: '138978afb03343a6cf7c199f54078da016e096f69b647cd2d3bf5e4b85caca0d',
  },
  contests: [],
  cases: [
    {
      id: 'ca-2024-primary-superior-court-san-francisco',
      office: SUPERIOR_COURT,
      contest: { date: '2024-03-05', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2023-10-30',
          closesOn: '2023-11-08',
          closesTime: null,
        },
      ],
      quote:
        'Candidate Guide Superior Court Judge March 5, 2024, Presidential Primary Election … 10 / 30 / 2023 – 11 / 08 / 2023 E-127 – E-118 Declaration of Intention Become a Candidate Form The period during which judicial candidates must file their Declaration of Intention form with the Department of Elections. … CAEC §§8101, 8105(b), 8200, 8201, 8202, 8023(a), 8104 - 8106',
    },
  ],
};
