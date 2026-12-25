// One of New Jersey's counties family fixtures (PIPE-rules-fixtures): the dates the Division of
// Elections published, each quoted from its timeline.
// The 2027 general election timeline: the year's contests and the direct-nomination petition.
import type { RulesFixture } from '../../../types.ts';
import {
  DECLINE_2027,
  GENERAL_2027,
  GENERAL_DAY_2027,
  INDEPENDENT_2027,
  electionYear,
} from './calendars.ts';
import { BERGEN_COMMISSIONERS } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: GENERAL_2027,
  contests: [
    {
      id: 'nj-2027-bergen-commissioners-contests',
      office: BERGEN_COMMISSIONERS,
      year: 2027,
      expect: electionYear('2027-06-08', '2027-11-02'),
      quote: `${INDEPENDENT_2027} ${GENERAL_DAY_2027}`,
    },
  ],
  cases: [
    {
      id: 'nj-2027-bergen-commissioners-independent',
      office: BERGEN_COMMISSIONERS,
      contest: { date: '2027-11-02', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          petitionOpens: null,
          opensOn: 'not_set_by_law',
          closesOn: '2027-06-08',
          petitionDue: '2027-06-08',
          closesTime: '16:00',
          withdrawalDeadline: '2027-08-13',
        },
      ],
      quote: `${INDEPENDENT_2027} ${DECLINE_2027}`,
    },
  ],
};
