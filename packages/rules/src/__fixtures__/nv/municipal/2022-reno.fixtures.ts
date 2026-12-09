// The June 14, 2022 primary and November 8, 2022 general elections from the Reno City Clerk's 2022
// Election page (a Wayback Machine copy of the city's own page, D-955), with the filing period from
// the first Monday in March to the second Friday after it (NRS 293C.175(2)(b)).
import type { RulesFixture } from '../../../types.ts';
import { RENO_MAYOR, cityContests, declarationCase } from './offices.ts';

const PRIMARY = { date: '2022-06-14', kind: 'primary', party: null } as const;

export const fixture: RulesFixture = {
  state: 'NV',
  source: {
    title: 'City of Reno, City Clerk, 2022 Election (web.archive.org capture 20220306075717)',
    url: 'https://www.reno.gov/government/departments/city-clerk/elections/2022-election',
    retrievedOn: '2026-12-08',
    sha256: '931c27aafcef66c96660d1ee464ac3043f9cbe4d40f93551dc202cc7a77f8f4b',
  },
  contests: [
    cityContests(
      'nv-2022-muni-reno-mayor',
      RENO_MAYOR,
      PRIMARY.date,
      '2022-11-08',
      'Primary Election: Tuesday, June 14, 2022 General Election: Tuesday, November 8, 2022',
    ),
  ],
  cases: [
    declarationCase(
      'nv-2022-muni-declaration-reno-mayor',
      RENO_MAYOR,
      PRIMARY,
      [{ track: 'nonpartisan', opensOn: '2022-03-07', closesOn: '2022-03-18' }],
      'Judicial & Non-Judicial Candidate Filing: March 7 - March 18, 2022',
    ),
  ],
};
