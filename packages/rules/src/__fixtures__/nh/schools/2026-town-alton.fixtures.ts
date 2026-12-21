// The Town of Alton's notice of the 2026 filing period for town and school offices on the
// non-partisan official ballot (the Alton School District elects with the town): 21 to 30 January,
// before 5:00 p.m. on the last day, for the election of 10 March 2026.
import type { RulesFixture } from '../../../types.ts';
import { SCHOOL_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NH',
  source: {
    title: 'Town of Alton, Filing Period Begins (event notice for January 21, 2026)',
    url: 'https://alton.nh.gov/events/filing-period-begins/',
    retrievedOn: '2026-12-16',
    sha256: '01eb813a537ed506226e03223fb313de52cc3a0b7ad6535492c58a69900e32c0',
  },
  contests: [],
  cases: [
    {
      id: 'nh-2026-town-alton-schoolBoard',
      office: SCHOOL_BOARD,
      contest: { date: '2026-03-10', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2026-01-21',
          closesOn: '2026-01-30',
          closesTime: '17:00',
          withdrawalDeadline: '2026-01-30',
        },
      ],
      quote:
        'Date January 21, 2026 Time All-day event First day for candidates for town and school offices with non-partisan official ballot to file declarations of candidacy with the town clerk. Filing period ends on Friday, January 30, 2026, at 5:00 p.m.',
    },
  ],
};
