// The 2024 regular primary: January 2 and the four business days after it.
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
      id: 'ut-2024-regular-stateBoardDistrict3-republican',
      office: STATE_BOARD_DISTRICT_3,
      contest: { date: '2024-06-25', kind: 'primary', party: 'republican' },
      expect: [{ track: 'party_primary', opensOn: '2024-01-02', closesOn: '2024-01-08' }],
      quote:
        'You must declare candidacy between Tuesday, January 2, 2024 and 5:00 p.m. on Monday, January 8, 2024*.',
    },
  ],
};
