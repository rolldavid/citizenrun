// Multnomah County Elections' notice of the regular district election of 16 May 2023, which elects
// the boards of its education service district, community colleges and school districts, with the
// filing deadline of ORS 255.235(2)(a).
import type { RulesFixture } from '../../../types.ts';
import { COLLEGE_BOARD } from './offices.ts';

const ELECTION = { date: '2023-05-16', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'OR',
  source: {
    title: 'Multnomah County, Notice of Election - May 2023 Special Election',
    url: 'https://multco.us/info/notice-election-may-2023-special-election',
    retrievedOn: '2026-12-09',
    sha256: '315a869e290e1d1fa4e5e41e8ea18b5e3c96a83af4a0c546d2fde2598e556761',
  },
  contests: [
    {
      id: 'or-2023-school-regular-district-election',
      office: COLLEGE_BOARD,
      year: 2023,
      expect: [ELECTION],
      quote:
        'On May 16, 2023, an election will be held for the purpose of electing board members to fill the positions and terms for the following districts.',
    },
  ],
  cases: [
    {
      id: 'or-2023-school-district-filing',
      office: COLLEGE_BOARD,
      contest: ELECTION,
      expect: [{ track: 'nonpartisan', closesOn: '2023-03-16', closesTime: '17:00' }],
      quote: 'no later than 5:00 p.m., March 16, 2023.',
    },
  ],
};
