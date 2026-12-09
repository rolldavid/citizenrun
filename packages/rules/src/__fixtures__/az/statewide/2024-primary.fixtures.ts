// The 2024 primary from the Greenlee County 2024 Election Dates: the election days, the last day of
// the nomination paper and petition window (A.R.S. 16-311(A), 16-314(A)) and the write-in
// nomination paper's last day (16-312(B)). The calendar prints the window's first day as Saturday
// 2 March, the 150th day unmoved; the newer 2026 calendar moves that day to the next business day,
// which governs the rule (D-962), so the 2024 first day is not a case.
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { GREENLEE_2024 } from './calendars.ts';
import { OTHER_YEAR_FILERS } from './offices.ts';

const DAYS = 'PRIMARY ELECTION DAY July 30, 2024 ... GENERAL ELECTION DAY November 5, 2024';
const WINDOW = 'Candidate Nomination Petitions & Papers March 2, 2024 – April 1, 2024';
const WRITE_IN = 'Last Day to File Nomination Papers for Write-In Candidates June 20, 2024';

const PRIMARY = { date: '2024-07-30', kind: 'primary' } as const;
/** The five party ballots of the 2024 primary, and the general election. */
const PARTISAN: readonly ContestRef[] = [
  { ...PRIMARY, party: 'democratic' },
  { ...PRIMARY, party: 'green' },
  { ...PRIMARY, party: 'libertarian' },
  { ...PRIMARY, party: 'no_labels' },
  { ...PRIMARY, party: 'republican' },
  { date: '2024-11-05', kind: 'general', party: null },
];

export const fixture: RulesFixture = {
  state: 'AZ',
  source: GREENLEE_2024,
  contests: OTHER_YEAR_FILERS.map(([name, office]) => ({
    id: `az-2024-${name}-contests`,
    office,
    year: 2024,
    expect: PARTISAN,
    quote: DAYS,
  })),
  cases: OTHER_YEAR_FILERS.flatMap(([name, office]) => [
    {
      id: `az-2024-primary-${name}-closes`,
      office,
      contest: { ...PRIMARY, party: 'republican' },
      expect: [{ track: 'party_primary', closesOn: '2024-04-01' }],
      quote: WINDOW,
    } as const,
    {
      id: `az-2024-primary-${name}-write-in`,
      office,
      contest: { ...PRIMARY, party: 'democratic' },
      expect: [{ track: 'write_in', closesOn: '2024-06-20' }],
      quote: WRITE_IN,
    } as const,
  ]),
};
