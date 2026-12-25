// One of New Jersey's counties family fixtures (PIPE-rules-fixtures): the dates the Division of
// Elections published, each quoted from its timeline.
// The 2023 general election timeline: the year's contests and the direct-nomination petition.
import type { RulesFixture } from '../../../types.ts';
import {
  DECLINE_2023,
  GENERAL_2023,
  GENERAL_DAY_2023,
  INDEPENDENT_2023,
  electionYear,
} from './calendars.ts';
import { BERGEN_COMMISSIONERS } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: GENERAL_2023,
  contests: [
    {
      id: 'nj-2023-bergen-commissioners-contests',
      office: BERGEN_COMMISSIONERS,
      year: 2023,
      expect: electionYear('2023-06-06', '2023-11-07'),
      quote: `${INDEPENDENT_2023} ${GENERAL_DAY_2023}`,
    },
  ],
  cases: [
    {
      id: 'nj-2023-bergen-commissioners-independent',
      office: BERGEN_COMMISSIONERS,
      contest: { date: '2023-11-07', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          petitionOpens: null,
          opensOn: 'not_set_by_law',
          closesOn: '2023-06-06',
          petitionDue: '2023-06-06',
          closesTime: '16:00',
          withdrawalDeadline: '2023-08-18',
        },
      ],
      quote: `${INDEPENDENT_2023} ${DECLINE_2023}`,
    },
  ],
};
