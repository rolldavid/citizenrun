// The 2024 municipal elections: the primary of 2024-08-20 and the general of 2024-11-05, and the
// application for nomination's window of W.S. 22-23-302, 96 to 81 days before the primary
// (2024-05-16 to 2024-05-31), as the City of Laramie's election guide published them.
import type { RulesFixture } from '../../../types.ts';
import { LARAMIE_COUNCIL } from './offices.ts';
import { LARAMIE_2024 } from './sources.ts';

export const fixture: RulesFixture = {
  state: 'WY',
  source: LARAMIE_2024,
  contests: [
    {
      id: 'wy-2024-municipal-laramie-council-elections',
      office: LARAMIE_COUNCIL,
      year: 2024,
      expect: [
        { date: '2024-08-20', kind: 'primary', party: null },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: 'PRIMARY ELECTION-AUGUST 20, 2024 … GENERAL ELECTION-NOVEMBER 5, 2024',
    },
  ],
  cases: [
    {
      id: 'wy-2024-municipal-laramie-council-application',
      office: LARAMIE_COUNCIL,
      contest: { date: '2024-08-20', kind: 'primary', party: null },
      expect: [{ track: 'nonpartisan', opensOn: '2024-05-16', closesOn: '2024-05-31' }],
      quote: 'Municipal Filing Period is May 16-May 31, 2024',
    },
  ],
};
