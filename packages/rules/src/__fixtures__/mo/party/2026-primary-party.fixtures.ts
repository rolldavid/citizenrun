// Scott County's precinct committeemen and committeewomen at the August 4, 2026 primary, from the
// county clerk's candidate filing information for the committees.
import type { RulesFixture } from '../../../types.ts';
import { NOTICE_2026, SCOTT_COMMITTEE } from './offices.ts';

const TITLE =
  'Candidate Filing Information Political Party Committeepersons August 4, 2026 Primary Election Scott County, Missouri';
const WINDOW =
  'When to File: Filing begins on Tuesday, February 24, 2026 at 8:00 a.m. Filing ends on Tuesday, March 31, 2026 at 5:00 p.m.';
const OFFICES =
  'Filing will take place for the following positions: Committeeman for each precinct and political party of the County Committeewoman for each precinct and political party of the County';

export const fixture: RulesFixture = {
  state: 'MO',
  source: NOTICE_2026,
  contests: [
    {
      id: 'mo-2026-scott-committee-contests',
      office: SCOTT_COMMITTEE,
      year: 2026,
      expect: [{ date: '2026-08-04', kind: 'primary', party: null }],
      quote: `${TITLE} … ${OFFICES}`,
    },
  ],
  cases: [
    {
      id: 'mo-2026-primary-scottCommittee',
      office: SCOTT_COMMITTEE,
      contest: { date: '2026-08-04', kind: 'primary', party: null },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2026-02-24',
          closesOn: '2026-03-31',
          closesTime: '17:00',
        },
      ],
      quote: `${TITLE} ${WINDOW} … ${OFFICES}`,
    },
  ],
};
