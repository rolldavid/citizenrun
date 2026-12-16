// The 2025 election of Water District No. 1 of Johnson County's positions 3, 4 and 5, from the
// Johnson County Election Office's page for the November 4, 2025 general election. June 1, 2025
// was a Sunday, so the declaration was due by noon on Monday, June 2 (K.S.A. 25-21a03(b), which
// K.S.A. 19-3507(b) applies to the board).
import type { RulesFixture } from '../../../types.ts';
import { WATER_ONE_BOARD } from './offices.ts';

const GENERAL = { date: '2025-11-04', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'KS',
  source: {
    title: 'November 4, 2025 General Election (Johnson County Election Office)',
    url: 'https://www.jocoelection.org/events-elections/november-4-2025-general-election',
    retrievedOn: '2026-12-15',
    sha256: 'c282b46589a0968f8891b513ea8083e8bac6e1af5e8039d69cad6e0f84c0bba0',
  },
  contests: [
    {
      id: 'ks-2025-water-one-contests',
      office: WATER_ONE_BOARD,
      year: 2025,
      expect: [GENERAL],
      quote:
        'November 4, 2025 General Election … Water District #1 of Johnson County - Positions 3, 4, 5 At-Large - 4 Year Term',
    },
  ],
  cases: [
    {
      id: 'ks-2025-water-one-declaration',
      office: WATER_ONE_BOARD,
      contest: GENERAL,
      expect: [{ track: 'nonpartisan', closesOn: '2025-06-02', closesTime: '12:00' }],
      quote:
        'The filing deadline for candidates for city, school board, and community college boards of trustees elections was at 12-noon on Monday, June 2, 2025.',
    },
  ],
};
