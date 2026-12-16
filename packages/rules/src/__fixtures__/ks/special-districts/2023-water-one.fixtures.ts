// The 2023 election of Water District No. 1 of Johnson County's positions 1, 2, 6 and 7, from the
// Johnson County Election Office's 2023 candidate packet for local offices: the filing and
// withdrawal deadline of June 1 at noon and the fall general election of November 7.
import type { RulesFixture } from '../../../types.ts';
import { WATER_ONE_BOARD } from './offices.ts';

const GENERAL = { date: '2023-11-07', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'KS',
  source: {
    title: 'Candidate Packet 2023, Local Offices (Johnson County Election Office)',
    url: 'https://www.jocoelection.org/sites/default/files/2023-07/Candidate%20Packet%202023%20-%20Local%20Offices2.pdf',
    retrievedOn: '2026-12-15',
    sha256: '234607163fc145d797aedf8e5a0b2a138ad978daa5525a1025e10e26ea5c1128',
  },
  contests: [
    {
      id: 'ks-2023-water-one-contests',
      office: WATER_ONE_BOARD,
      year: 2023,
      expect: [GENERAL],
      quote:
        'November 7 FALL GENERAL ELECTION (K.S.A. 25-2107(a), K.S.A. 25-2502(a), K.S.A. 25-2102(a), K.S.A. 25-101)',
    },
  ],
  cases: [
    {
      id: 'ks-2023-water-one-declaration',
      office: WATER_ONE_BOARD,
      contest: GENERAL,
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2023-06-01',
          closesTime: '12:00',
          withdrawalDeadline: '2023-06-01',
        },
      ],
      quote:
        'June 1 Filing and Withdrawal Deadline (12 noon) (K.S.A. 25-205, K.S.S. 25-305(a), K.S.A. 25-306a)',
    },
  ],
};
