// One of New Jersey's counties family fixtures (PIPE-rules-fixtures): the dates the Division of
// Elections published, each quoted from its timeline.
// The 2027 primary timeline: the primary petition of a county office.
import type { RulesFixture } from '../../../types.ts';
import { PRIMARY_2027, PRIMARY_PETITION_2027 } from './calendars.ts';
import { BERGEN_COMMISSIONERS } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: PRIMARY_2027,
  contests: [],
  cases: [
    {
      id: 'nj-2027-bergen-commissioners-party-primary',
      office: BERGEN_COMMISSIONERS,
      contest: { date: '2027-06-08', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          petitionOpens: null,
          opensOn: 'not_set_by_law',
          closesOn: '2027-03-29',
          petitionDue: '2027-03-29',
          closesTime: '16:00',
          withdrawalDeadline: null,
        },
      ],
      quote: PRIMARY_PETITION_2027,
    },
  ],
};
