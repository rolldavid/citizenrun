// The Office of Elections' Candidate's Manual for the 2024 Elections: the mayor and council districts
// I, III, V, VII and IX elected at the primary of August 10 and the general of November 5, with
// nomination papers available from February 1, filed by 4:30 p.m. on June 4, and a withdrawal for
// any reason by 4:30 p.m. on June 5.
import type { RulesFixture } from '../../../types.ts';
import { HONOLULU_OFFICES, cityContests } from './offices.ts';

const DATES =
  'Primary Election August 10, 2024 Ballots must be received by the County Elections Division by close of voting, 7:00 PM. … General Election November 5, 2024 Ballots must be received by the County Elections Division by close of voting, 7:00 PM.';
const FILING =
  'For the 2024 Elections, candidates may begin to apply and receive nomination papers on February 1. Completed nomination papers must be filed by June 4, 2024, 4:30 PM, in order to become a candidate and appear on the ballot. … Candidates who have filed a nomination paper may withdraw their candidacy for any reason by 4:30 PM on June 5, 2024.';
const NOMINATION = {
  track: 'nonpartisan',
  opensOn: '2024-02-01',
  closesOn: '2024-06-04',
  closesTime: '16:30',
  withdrawalDeadline: '2024-06-05',
} as const;
const PRIMARY = { date: '2024-08-10', kind: 'primary', party: null } as const;

export const fixture: RulesFixture = {
  state: 'HI',
  source: {
    title: 'Office of Elections, State of Hawaii: Candidate’s Manual, 2024 Elections',
    url: 'https://elections.hawaii.gov/wp-content/uploads/2024-Candidates-Manual.pdf',
    retrievedOn: '2026-12-07',
    sha256: '8ab1ac717aed83979a77b4edb42f46dae8b4c77726dab05de231a06694c1fd16',
  },
  contests: [
    {
      id: 'hi-2024-muni-mayor-contests',
      office: HONOLULU_OFFICES.mayor,
      year: 2024,
      expect: cityContests('2024-08-10', '2024-11-05'),
      quote: `City and County of Honolulu Office Mayor … Seats Available and Districts 1 of 1, nonpartisan, City and County of Honolulu Term 4 years, January 2025 to January 2029 … ${DATES}`,
    },
    {
      id: 'hi-2024-muni-council-i-contests',
      office: HONOLULU_OFFICES.councilI,
      year: 2024,
      expect: cityContests('2024-08-10', '2024-11-05'),
      quote: `Councilmember … Seats Available and Districts 5 of 9, nonpartisan, Council I, III, V, VII, IX Term 4 years, January 2025 to January 2029 … ${DATES}`,
    },
    {
      id: 'hi-2024-muni-council-ii-no-contest',
      office: HONOLULU_OFFICES.councilII,
      year: 2024,
      expect: [],
      quote: 'Seats Available and Districts 5 of 9, nonpartisan, Council I, III, V, VII, IX',
    },
  ],
  cases: [
    {
      id: 'hi-2024-muni-nomination-mayor',
      office: HONOLULU_OFFICES.mayor,
      contest: PRIMARY,
      expect: [NOMINATION],
      quote: FILING,
    },
    {
      id: 'hi-2024-muni-nomination-council-i',
      office: HONOLULU_OFFICES.councilI,
      contest: PRIMARY,
      expect: [NOMINATION],
      quote: FILING,
    },
  ],
};
