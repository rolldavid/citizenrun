// One of New Jersey's counties family fixtures (PIPE-rules-fixtures): the dates the Division of
// Elections published, each quoted from its timeline.
// The 2025 general election timeline: the year's contests and the direct-nomination petition.
import type { RulesFixture } from '../../../types.ts';
import {
  DECLINE_2025,
  GENERAL_2025,
  GENERAL_DAY_2025,
  INDEPENDENT_2025,
  electionYear,
} from './calendars.ts';
import { BERGEN_COMMISSIONERS } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: GENERAL_2025,
  contests: [
    {
      id: 'nj-2025-bergen-commissioners-contests',
      office: BERGEN_COMMISSIONERS,
      year: 2025,
      expect: electionYear('2025-06-10', '2025-11-04'),
      quote: `${INDEPENDENT_2025} ${GENERAL_DAY_2025}`,
    },
  ],
  cases: [
    {
      id: 'nj-2025-bergen-commissioners-independent',
      office: BERGEN_COMMISSIONERS,
      contest: { date: '2025-11-04', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          petitionOpens: null,
          opensOn: 'not_set_by_law',
          closesOn: '2025-06-10',
          petitionDue: '2025-06-10',
          closesTime: '16:00',
          withdrawalDeadline: '2025-08-15',
        },
      ],
      quote: `${INDEPENDENT_2025} ${DECLINE_2025}`,
    },
  ],
};
