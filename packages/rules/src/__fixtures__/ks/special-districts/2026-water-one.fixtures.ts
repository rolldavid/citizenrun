// No election of Water District No. 1 of Johnson County in 2026: the Johnson County Election
// Office's page for the November 3, 2026 general election lists what is on the ballot, and the
// water district board is not on it (its members are elected in odd-numbered years).
import type { RulesFixture } from '../../../types.ts';
import { WATER_ONE_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'KS',
  source: {
    title: 'November 3, 2026 General Election (Johnson County Election Office)',
    url: 'https://www.jocoelection.org/events-elections/november-3-2026-general-election',
    retrievedOn: '2026-12-15',
    sha256: '07e6d3c8d05927f9238b396bea25fd498f20b0fcfcacd2b28c394a32ca783f22',
  },
  contests: [
    {
      id: 'ks-2026-water-one-contests',
      office: WATER_ONE_BOARD,
      year: 2026,
      expect: [],
      quote:
        'The following will be on a November 3, 2026 general election ballot in Johnson County, Kansas:',
    },
  ],
  cases: [],
};
