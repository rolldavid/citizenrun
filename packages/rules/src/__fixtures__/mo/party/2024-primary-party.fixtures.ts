// Scott County's precinct committeemen and committeewomen at the August 6, 2024 primary, from the
// county clerk's candidate filing information for the committees.
import type { RulesFixture } from '../../../types.ts';
import { NOTICE_2024, SCOTT_COMMITTEE } from './offices.ts';

const TITLE =
  'Candidate Filing Information Political Party Committeepersons – August 6, 2024 Primary Election Scott County, Missouri';
const WINDOW =
  'When to File: Filing begins on Tuesday, February 27, 2024 at 8:00 a.m. Filing ends on Tuesday, March 26, 2024 at 5:00 p.m.';
const OFFICES =
  'Filing will take place for the following positions: Committeeman for each precinct and political party of the County Committeewoman for each precinct and political party of the County';

export const fixture: RulesFixture = {
  state: 'MO',
  source: NOTICE_2024,
  contests: [
    {
      id: 'mo-2024-scott-committee-contests',
      office: SCOTT_COMMITTEE,
      year: 2024,
      expect: [{ date: '2024-08-06', kind: 'primary', party: null }],
      quote: `${TITLE} … ${OFFICES}`,
    },
  ],
  cases: [
    {
      id: 'mo-2024-primary-scottCommittee',
      office: SCOTT_COMMITTEE,
      contest: { date: '2024-08-06', kind: 'primary', party: null },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2024-02-27',
          closesOn: '2024-03-26',
          closesTime: '17:00',
        },
      ],
      quote: `${TITLE} ${WINDOW} … ${OFFICES}`,
    },
  ],
};
