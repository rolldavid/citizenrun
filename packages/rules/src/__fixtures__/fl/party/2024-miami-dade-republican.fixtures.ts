// 2024: the Republican executive committee members and the state committeeman and committeewoman of
// Miami-Dade County, elected at the August 20 primary, qualify from noon of Monday June 10 to noon of
// Friday June 14 (the 71st and 67th days before the primary), from the Miami-Dade County Elections
// Department's 2024 Republican qualifying information.
import type { RulesFixture } from '../../../types.ts';
import { MIAMI_DADE_REPUBLICAN_2024, PRECINCT_COMMITTEE, STATE_COMMITTEE } from './offices.ts';

const ELECTION = 'ELECTION DATE: August 20, 2024 – Primary [F.S. 103.091(4)]';
const QUALIFYING =
  'QUALIFYING DATES: [F.S. 103.091(4)] Noon, Monday, June 10, 2024, to Noon, Friday, June 14, 2024.';
const SEATS =
  'There will be a total of 80 Committeemen and 80 Committeewomen as well as 1 State Committeeman and 1 State Committeewoman elected at-large countywide.';
const CONTEST = { date: '2024-08-20', kind: 'primary', party: 'republican' } as const;
const TRACKS = [
  { track: 'party_primary', opensOn: '2024-06-10', closesOn: '2024-06-14', closesTime: '12:00' },
] as const;

export const fixture: RulesFixture = {
  state: 'FL',
  source: MIAMI_DADE_REPUBLICAN_2024,
  contests: [
    {
      id: 'fl-party-2024-state-committee-contests',
      office: STATE_COMMITTEE,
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
      id: 'fl-party-2024-executive-committee-republican',
      office: PRECINCT_COMMITTEE,
      contest: CONTEST,
      expect: TRACKS,
      quote: `${SEATS} … ${ELECTION} ${QUALIFYING}`,
    },
    {
      id: 'fl-party-2024-state-committee-republican',
      office: STATE_COMMITTEE,
      contest: CONTEST,
      expect: TRACKS,
      quote: `${SEATS} … ${ELECTION} ${QUALIFYING}`,
    },
  ],
};
