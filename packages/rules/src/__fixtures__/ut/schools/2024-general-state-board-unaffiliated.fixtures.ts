// The 2024 general: June 15, 2024 was a Saturday and Monday, June 17 Utah's Juneteenth holiday, so
// the unaffiliated deadline was Tuesday, June 18. Run by the state test with Utah's holidays.
import type { RulesFixture } from '../../../types.ts';
import { STATE_BOARD_DISTRICT_3 } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'UT',
  source: {
    title: 'State of Utah 2024 Candidate Manual',
    url: 'https://vote.utah.gov/wp-content/uploads/2024/03/2024-Candidate-Manual-Digital-Version-6-1.pdf',
    retrievedOn: '2026-12-04',
    sha256: '186f8bff0f11197a2b4d801206af76d446e4456e83577db112ea439834eadc44',
  },
  contests: [],
  cases: [
    {
      id: 'ut-2024-general-stateBoardDistrict3-unaffiliated',
      office: STATE_BOARD_DISTRICT_3,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          opensOn: '2024-01-02',
          closesOn: '2024-06-18',
          closesTime: '17:00',
        },
      ],
      quote:
        'After the required number of signatures are verified, you must declare candidacy with the appropriate filing officer between January 2, 2024 and 5:00 p.m. on June 18, 2024*.',
    },
  ],
};
