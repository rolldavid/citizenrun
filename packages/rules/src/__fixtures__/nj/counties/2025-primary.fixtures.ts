// One of New Jersey's counties family fixtures (PIPE-rules-fixtures): the dates the Division of
// Elections published, each quoted from its timeline.
// The 2025 primary timeline: the primary petition of a county office.
import type { RulesFixture } from '../../../types.ts';
import { PRIMARY_2025, PRIMARY_PETITION_2025 } from './calendars.ts';
import { BERGEN_COMMISSIONERS } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: PRIMARY_2025,
  contests: [],
  cases: [
    {
      id: 'nj-2025-bergen-commissioners-party-primary',
      office: BERGEN_COMMISSIONERS,
      contest: { date: '2025-06-10', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          petitionOpens: null,
          opensOn: 'not_set_by_law',
          closesOn: '2025-03-24',
          petitionDue: '2025-03-24',
          closesTime: '16:00',
          withdrawalDeadline: null,
        },
      ],
      quote: PRIMARY_PETITION_2025,
    },
  ],
};
