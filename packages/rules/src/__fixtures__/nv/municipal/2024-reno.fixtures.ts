// The June 11, 2024 primary and November 5, 2024 general elections from the Reno City Clerk's 2024
// Election page, with the non-judicial filing period (NRS 293C.175(2)(b)).
import type { RulesFixture } from '../../../types.ts';
import { RENO_WARD_1, cityContests, declarationCase } from './offices.ts';

const PRIMARY = { date: '2024-06-11', kind: 'primary', party: null } as const;

export const fixture: RulesFixture = {
  state: 'NV',
  source: {
    title: 'City of Reno, City Clerk, 2024 Election',
    url: 'https://reno.gov/government/departments/city-clerk/elections/2024-election.php',
    retrievedOn: '2026-12-08',
    sha256: '62275a38b8526c7023dbf257474a27f0d4a91c6e9570fd4a5bc897f32335cbd7',
  },
  contests: [
    cityContests(
      'nv-2024-muni-reno-council-ward-1',
      RENO_WARD_1,
      PRIMARY.date,
      '2024-11-05',
      'June Primary Elections Primary Election: Tuesday, June 11, 2024. Early Voting, Saturday May 25 through Friday, June 7, 2024. City of Reno City Council Primary Canvassing: Friday, June 21, 2024. November General Elections General Election: Tuesday, November 5, 2024.',
    ),
  ],
  cases: [
    declarationCase(
      'nv-2024-muni-declaration-reno-council-ward-1',
      RENO_WARD_1,
      PRIMARY,
      [{ track: 'nonpartisan', opensOn: '2024-03-04', closesOn: '2024-03-15' }],
      'Non-Judicial Candidate Filing: March 4 - March 15, 2024',
    ),
  ],
};
