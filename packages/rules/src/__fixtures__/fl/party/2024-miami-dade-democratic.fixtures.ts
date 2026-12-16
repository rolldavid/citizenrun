// 2024: the Democratic executive committee members of Miami-Dade County, elected at the August 20
// primary, qualify from noon of Monday June 10 to noon of Friday June 14, from the Miami-Dade County
// Elections Department's 2024 Democratic qualifying information.
import type { RulesFixture } from '../../../types.ts';
import { MIAMI_DADE_DEMOCRATIC_2024, PRECINCT_COMMITTEE } from './offices.ts';

const ELECTION = 'ELECTION DATE: August 20, 2024 – Primary [F.S. 103.091(4)]';
const QUALIFYING =
  'QUALIFYING DATES: [F.S. 103.091(4)] Noon, Monday, June 10, 2024, to Noon, Friday, June 14, 2024.';

export const fixture: RulesFixture = {
  state: 'FL',
  source: MIAMI_DADE_DEMOCRATIC_2024,
  contests: [
    {
      id: 'fl-party-2024-executive-committee-contests',
      office: PRECINCT_COMMITTEE,
      year: 2024,
      expect: [
        { date: '2024-08-20', kind: 'primary', party: 'democratic' },
        { date: '2024-08-20', kind: 'primary', party: 'republican' },
      ],
      quote: ELECTION,
    },
  ],
  cases: [
    {
      id: 'fl-party-2024-executive-committee-democratic',
      office: PRECINCT_COMMITTEE,
      contest: { date: '2024-08-20', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2024-06-10',
          closesOn: '2024-06-14',
          closesTime: '12:00',
        },
      ],
      quote: `${ELECTION} ${QUALIFYING}`,
    },
  ],
};
