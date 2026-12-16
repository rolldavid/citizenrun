// The 2024 primary (2024-08-06) and general election (2024-11-05) on the Douglas County Clerk's
// 2024 township filing requirements: June 1, 2024 was a Saturday, so the party declaration was due
// by noon on Monday, June 3 (K.S.A. 25-205(a)); the independent nomination petition by noon, August 5.
import type { RulesFixture } from '../../../types.ts';
import { independentCases, partyCases, townshipContests } from './offices.ts';

const DATES = 'Primary: August 6 General: November 5';
const PARTY = 'Noon, June 3 for Partisan Filings [KSA 25‐205]';
const INDEPENDENT = 'Noon, August 5 for Independent Nominations [KSA 25‐305(b)]';

export const fixture: RulesFixture = {
  state: 'KS',
  source: {
    title: 'Douglas County, Kansas: 2024 Candidate Information, Townships - Filing Requirements',
    url: 'https://dgcoks.gov/sites/default/files/2024-01/2024%20Candidate%20Filing%20Information%20-%20Township.pdf',
    retrievedOn: '2026-12-14',
    sha256: '9a6b2246e62296a7d5bedff003a2074fb1afd46df6768485a9d964d353b537a4',
  },
  contests: townshipContests(2024, ['trustee', 'treasurer'], '2024-08-06', '2024-11-05', DATES),
  cases: [
    ...partyCases(
      'ks-2024-township-party',
      ['trustee', 'treasurer'],
      '2024-08-06',
      [{ track: 'party_primary', closesOn: '2024-06-03', closesTime: '12:00' }],
      PARTY,
    ),
    ...independentCases(
      'ks-2024-township-independent',
      ['trustee', 'treasurer'],
      '2024-11-05',
      [{ track: 'independent', closesOn: '2024-08-05', petitionDue: '2024-08-05', closesTime: '12:00' }],
      INDEPENDENT,
    ),
  ],
};
