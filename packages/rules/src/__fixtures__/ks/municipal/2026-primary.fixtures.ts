// The 2026 primary (2026-08-04) and general election (2026-11-03) on the Saline County Clerk's 2026
// election information: the township clerk's party declaration due by noon, Monday, June 1, and the
// independent nomination petition by noon, Monday, August 3.
import type { RulesFixture } from '../../../types.ts';
import { independentCases, partyCases, townshipContests } from './offices.ts';

const DATES =
  'PRIMARY ELECTION– Tuesday, August 4 Party Change Deadline for the Primary – June 1st at Noon GENERAL ELECTION – Tuesday, November 3';
const PARTY = 'Noon, Monday, June 1 (also deadline to withdraw)';
const INDEPENDENT = 'Independent Nominations: Noon, Monday August 3';

export const fixture: RulesFixture = {
  state: 'KS',
  source: {
    title: 'Saline County, Kansas: Election Filing Information 2026',
    url: 'https://www.salinecountyks.gov/media/Election%20Office/Election%20Filing%20Information%202026.pdf',
    retrievedOn: '2026-12-14',
    sha256: 'deb8cefaf1488959b9172cd7c2e171da0981eba00c11b6b874934852583c56f8',
  },
  contests: townshipContests(2026, ['clerk'], '2026-08-04', '2026-11-03', DATES),
  cases: [
    ...partyCases(
      'ks-2026-township-party',
      ['clerk'],
      '2026-08-04',
      [{ track: 'party_primary', closesOn: '2026-06-01', closesTime: '12:00' }],
      PARTY,
    ),
    ...independentCases(
      'ks-2026-township-independent',
      ['clerk'],
      '2026-11-03',
      [{ track: 'independent', closesOn: '2026-08-03', petitionDue: '2026-08-03', closesTime: '12:00' }],
      INDEPENDENT,
    ),
  ],
};
