// The Office of Elections' Candidate's Manual for the 2026 Elections: council districts II, IV, VI
// and VIII elected at the primary of August 8 and the general of November 3 (no mayoral election),
// with nomination papers available from Monday, February 2 (February 1 was a Sunday), filed by
// 4:30 p.m. on June 2, and a withdrawal for any reason by 4:30 p.m. on June 3.
import type { RulesFixture } from '../../../types.ts';
import { HONOLULU_OFFICES, cityContests } from './offices.ts';

const CONTESTS_LIST =
  'City and County of Honolulu • Councilmember districts II, IV, VI, VIII';

export const fixture: RulesFixture = {
  state: 'HI',
  source: {
    title: 'Office of Elections, State of Hawaii: Candidate’s Manual, 2026 Elections',
    url: 'https://elections.hawaii.gov/wp-content/uploads/2026-Candidates-Manual.pdf',
    retrievedOn: '2026-12-07',
    sha256: '30c4af1451509b38e05e6e26863e86b30d3df292f4f2a9d2a83e0309fdca3345',
  },
  contests: [
    {
      id: 'hi-2026-muni-council-ii-contests',
      office: HONOLULU_OFFICES.councilII,
      year: 2026,
      expect: cityContests('2026-08-08', '2026-11-03'),
      quote: `${CONTESTS_LIST} … Sat | Aug 8, 2026 PRIMARY ELECTION … Tue | Nov 3, 2026 GENERAL ELECTION`,
    },
    {
      id: 'hi-2026-muni-council-i-no-contest',
      office: HONOLULU_OFFICES.councilI,
      year: 2026,
      expect: [],
      quote: CONTESTS_LIST,
    },
    {
      id: 'hi-2026-muni-mayor-no-contest',
      office: HONOLULU_OFFICES.mayor,
      year: 2026,
      expect: [],
      quote: CONTESTS_LIST,
    },
  ],
  cases: [
    {
      id: 'hi-2026-muni-nomination-council-ii',
      office: HONOLULU_OFFICES.councilII,
      contest: { date: '2026-08-08', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2026-02-02',
          closesOn: '2026-06-02',
          closesTime: '16:30',
          withdrawalDeadline: '2026-06-03',
        },
      ],
      quote:
        'For the 2026 Elections, candidates may begin to apply and receive nomination papers on February 2. Completed nomination papers must be filed by June 2, 2026, 4:30 PM, in order to become a candidate and appear on the ballot. … Wed | Jun 3, 2026 | 4:30 pm Deadline: Candidate Withdrawal For Any Reason',
    },
  ],
};
