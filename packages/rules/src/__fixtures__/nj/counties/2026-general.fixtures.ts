// One of New Jersey's counties family fixtures (PIPE-rules-fixtures): the dates the Division of
// Elections published, each quoted from its timeline.
// The 2026 general election timeline: the year's contests and the direct-nomination petition.
import type { RulesFixture } from '../../../types.ts';
import {
  DECLINE_2026,
  GENERAL_2026,
  GENERAL_DAY_2026,
  INDEPENDENT_2026,
  electionYear,
} from './calendars.ts';
import { BERGEN_COMMISSIONERS } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: GENERAL_2026,
  contests: [
    {
      id: 'nj-2026-bergen-commissioners-contests',
      office: BERGEN_COMMISSIONERS,
      year: 2026,
      expect: electionYear('2026-06-02', '2026-11-03'),
      quote: `${INDEPENDENT_2026} ${GENERAL_DAY_2026}`,
    },
  ],
  cases: [
    {
      id: 'nj-2026-bergen-commissioners-independent',
      office: BERGEN_COMMISSIONERS,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          petitionOpens: null,
          opensOn: 'not_set_by_law',
          closesOn: '2026-06-02',
          petitionDue: '2026-06-02',
          closesTime: '16:00',
          withdrawalDeadline: '2026-08-14',
        },
      ],
      quote: `${INDEPENDENT_2026} ${DECLINE_2026}`,
    },
  ],
};
