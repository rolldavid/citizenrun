// One of New Jersey's counties family fixtures (PIPE-rules-fixtures): the dates the Division of
// Elections published, each quoted from its timeline.
// The 2026 primary timeline: the primary petition of a county office.
import type { RulesFixture } from '../../../types.ts';
import { PRIMARY_2026, PRIMARY_PETITION_2026 } from './calendars.ts';
import { BERGEN_COMMISSIONERS } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: PRIMARY_2026,
  contests: [],
  cases: [
    {
      id: 'nj-2026-bergen-commissioners-party-primary',
      office: BERGEN_COMMISSIONERS,
      contest: { date: '2026-06-02', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          petitionOpens: null,
          opensOn: 'not_set_by_law',
          closesOn: '2026-03-23',
          petitionDue: '2026-03-23',
          closesTime: '16:00',
          withdrawalDeadline: null,
        },
      ],
      quote: PRIMARY_PETITION_2026,
    },
  ],
};
