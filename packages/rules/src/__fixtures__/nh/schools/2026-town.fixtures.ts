// The Secretary of State's 2026-2027 Political Calendar (RSA 652:21), read from the web.archive.org
// capture 20261130033601 of the Secretary of State's own page: the town election of 10 March 2026,
// and the official ballot (SB2) election of the same day.
import type { RulesFixture } from '../../../types.ts';
import { OYSTER_RIVER_BOARD, SCHOOL_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NH',
  source: {
    title:
      'New Hampshire Secretary of State, 2026-2027 Political Calendar (web.archive.org capture 20261130033601)',
    url: 'https://www.sos.nh.gov/elections/2026-2027-political-calendar',
    retrievedOn: '2026-12-16',
    sha256: '16fad5c81d16960520ab9328c68a09dd927bb2f3bdbd09ca64a045b473bf89ea',
  },
  contests: [
    {
      id: 'nh-2026-town-schoolBoard-contests',
      office: SCHOOL_BOARD,
      year: 2026,
      expect: [{ date: '2026-03-10', kind: 'general', party: null }],
      quote: 'TOWN ELECTION – March 10, 2026',
    },
    {
      id: 'nh-2026-town-oysterRiverBoard-contests',
      office: OYSTER_RIVER_BOARD,
      year: 2026,
      expect: [{ date: '2026-03-10', kind: 'general', party: null }],
      quote: 'SB2 TOWN ELECTION – March 10, 2026',
    },
  ],
  cases: [],
};
