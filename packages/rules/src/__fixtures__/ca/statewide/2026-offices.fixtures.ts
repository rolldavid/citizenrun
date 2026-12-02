import type { RulesFixture } from '../../../types.ts';
import { BOARD_OF_EQUALIZATION } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'CA',
  source: {
    title:
      'Offices and Subdivisions, June 2, 2026, Statewide Direct Primary Election and November 3, 2026, General Election',
    url: 'https://elections.cdn.sos.ca.gov/statewide-elections/2026-primary/election-guide/section-9-offices-subdivisions.pdf',
    retrievedOn: '2026-12-02',
    sha256: '14f8dbb7d62598e2b233bffccca99d4ce3e31ed613efcde0c6d60d79dbf20c43',
  },
  contests: [
    {
      id: 'ca-2026-board-of-equalization-contests',
      office: BOARD_OF_EQUALIZATION,
      year: 2026,
      expect: [
        { date: '2026-06-02', kind: 'primary', party: null },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote:
        'Counties Within State Board of Equalization Districts … June 2, 2026, Statewide Direct Primary Election November 3, 2026, General Election',
    },
  ],
  cases: [],
};
