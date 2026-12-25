// One of New Jersey's counties family fixtures (PIPE-rules-fixtures): the dates the Division of
// Elections published, each quoted from its timeline.
// The 2024 general election timeline: the year's contests and the direct-nomination petition.
import type { RulesFixture } from '../../../types.ts';
import {
  DECLINE_2024,
  GENERAL_2024,
  GENERAL_DAY_2024,
  INDEPENDENT_2024,
  electionYear,
} from './calendars.ts';
import { BERGEN_COMMISSIONERS } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: GENERAL_2024,
  contests: [
    {
      id: 'nj-2024-bergen-commissioners-contests',
      office: BERGEN_COMMISSIONERS,
      year: 2024,
      expect: electionYear('2024-06-04', '2024-11-05'),
      quote: `${INDEPENDENT_2024} ${GENERAL_DAY_2024}`,
    },
  ],
  cases: [
    {
      id: 'nj-2024-bergen-commissioners-independent',
      office: BERGEN_COMMISSIONERS,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          petitionOpens: null,
          opensOn: 'not_set_by_law',
          closesOn: '2024-06-04',
          petitionDue: '2024-06-04',
          closesTime: '16:00',
          withdrawalDeadline: '2024-08-16',
        },
      ],
      quote: `${INDEPENDENT_2024} ${DECLINE_2024}`,
    },
  ],
};
