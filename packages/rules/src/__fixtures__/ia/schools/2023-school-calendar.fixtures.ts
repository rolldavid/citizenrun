// The Secretary of State's 2023 School Election Candidate's Calendar (Revised 5/2023), as
// Poweshiek County publishes it: nomination papers with the school secretary or the community
// college board secretary from August 28 to 5 p.m. on September 21, for the election of November 7.
import type { RulesFixture } from '../../../types.ts';
import { COLLEGE_BOARD, SCHOOL_BOARD } from './offices.ts';

const OPENS =
  'Monday, August 28 Candidate Filing Begins First day to file nomination papers with the school secretary or community college board secretary.';
const CLOSES =
  'Thursday, September 21 5:00 p.m. Candidate Filing Deadline Last day to file nomination papers with the school secretary or community college board secretary. Deadline is 5 p.m.';
const ELECTION = 'Tuesday, November 7 School Election Day';

export const fixture: RulesFixture = {
  state: 'IA',
  source: {
    title: '2023 School Election Candidate’s Calendar (Iowa Secretary of State, Revised 5/2023)',
    url: 'https://poweshiekcounty.iowa.gov/files/school_election_candidates_calendar_2023_33883.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'e0137075f8ab88243c76fa091cb4a15121476453fdcc4ee1b66041470bd1c683',
  },
  contests: [
    {
      id: 'ia-2023-school-regular',
      office: SCHOOL_BOARD,
      year: 2023,
      expect: [{ date: '2023-11-07', kind: 'general', party: null }],
      quote: ELECTION,
    },
    {
      id: 'ia-2023-college-regular',
      office: COLLEGE_BOARD,
      year: 2023,
      expect: [{ date: '2023-11-07', kind: 'general', party: null }],
      quote: ELECTION,
    },
  ],
  cases: [
    {
      id: 'ia-2023-school-board',
      office: SCHOOL_BOARD,
      contest: { date: '2023-11-07', kind: 'general', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2023-08-28', closesOn: '2023-09-21', closesTime: '17:00' },
      ],
      quote: `${OPENS} … ${CLOSES} … ${ELECTION}`,
    },
    {
      id: 'ia-2023-college-board',
      office: COLLEGE_BOARD,
      contest: { date: '2023-11-07', kind: 'general', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2023-08-28', closesOn: '2023-09-21', closesTime: '17:00' },
      ],
      quote: `${OPENS} … ${CLOSES} … ${ELECTION}`,
    },
  ],
};
