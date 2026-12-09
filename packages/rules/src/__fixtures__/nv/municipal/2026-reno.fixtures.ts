// The June 9, 2026 primary and November 3, 2026 general elections from the Reno City Clerk's 2026
// Election page, with the non-judicial filing period and the closing hour of its last day
// (NRS 293C.175(2)(b)).
import type { RulesFixture } from '../../../types.ts';
import { RENO_WARD_2, cityContests, declarationCase } from './offices.ts';

const PRIMARY = { date: '2026-06-09', kind: 'primary', party: null } as const;

export const fixture: RulesFixture = {
  state: 'NV',
  source: {
    title: 'City of Reno, City Clerk, 2026 Election',
    url: 'https://reno.gov/government/departments/city-clerk/elections/2026-election.php',
    retrievedOn: '2026-12-08',
    sha256: '94a4a7fca73aeecd5c5d6b04496303ac8ed365411c1a2374630205d71cc7726d',
  },
  contests: [
    cityContests(
      'nv-2026-muni-reno-council-ward-2',
      RENO_WARD_2,
      PRIMARY.date,
      '2026-11-03',
      '2026 Primary Election Day: Tuesday, June 9, 2026 2026 General Elections Early Voting: Saturday, October 17, 2026, through Friday, October 30, 2026 2026 General Election Day: Tuesday, November 3, 2026',
    ),
  ],
  cases: [
    declarationCase(
      'nv-2026-muni-declaration-reno-council-ward-2',
      RENO_WARD_2,
      PRIMARY,
      [{ track: 'nonpartisan', opensOn: '2026-03-02', closesOn: '2026-03-13', closesTime: '17:00' }],
      'Non-Judicial: City Attorney, Mayor, Council Member Wards 2, and 4: Monday, March 2, through Friday, March 13, 2026 9 AM - 4 PM Mar 2 - Mar 12 9 AM - 5 PM Mar 13',
    ),
  ],
};
