// 2026: a primary and a general election and no presidential election, so no party executive
// committee member is elected (s. 103.091(4)), from the Division of Elections' 2026 calendar.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026, PRECINCT_COMMITTEE, STATE_COMMITTEE } from './offices.ts';

const QUOTE =
  'August 18, 2026 (Tue) Primary Election §100.061, F.S. – On the Tuesday 11 weeks prior to the General Election … November 3, 2026 (Tue) General Election §100.031, F.S. – On the 1st Tuesday after the 1st Monday in November of each even numbered';

export const fixture: RulesFixture = {
  state: 'FL',
  source: CALENDAR_2026,
  contests: [
    {
      id: 'fl-party-2026-executive-committee-contests',
      office: PRECINCT_COMMITTEE,
      year: 2026,
      expect: [],
      quote: QUOTE,
    },
    {
      id: 'fl-party-2026-state-committee-contests',
      office: STATE_COMMITTEE,
      year: 2026,
      expect: [],
      quote: QUOTE,
    },
  ],
  cases: [],
};
