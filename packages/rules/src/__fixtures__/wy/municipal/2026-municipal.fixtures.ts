// The 2026 municipal elections: the primary of 2026-08-18 and the general of 2026-11-03, and the
// application for nomination's window of W.S. 22-23-302, 96 to 81 days before the primary
// (2026-05-14 to 2026-05-29), as the City of Cheyenne's election guide published them.
import type { RulesFixture } from '../../../types.ts';
import { CHEYENNE_COUNCIL } from './offices.ts';
import { CHEYENNE_2026 } from './sources.ts';

export const fixture: RulesFixture = {
  state: 'WY',
  source: CHEYENNE_2026,
  contests: [
    {
      id: 'wy-2026-municipal-cheyenne-council-elections',
      office: CHEYENNE_COUNCIL,
      year: 2026,
      expect: [
        { date: '2026-08-18', kind: 'primary', party: null },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: 'PRIMARY ELECTION – AUGUST 18, 2026 … GENERAL ELECTION – NOVEMBER 3, 2026',
    },
  ],
  cases: [
    {
      id: 'wy-2026-municipal-cheyenne-council-application',
      office: CHEYENNE_COUNCIL,
      contest: { date: '2026-08-18', kind: 'primary', party: null },
      expect: [{ track: 'nonpartisan', opensOn: '2026-05-14', closesOn: '2026-05-29' }],
      quote: 'NOMINATION FILING DATES WHEN: May 14 through May 29, 2026',
    },
  ],
};
