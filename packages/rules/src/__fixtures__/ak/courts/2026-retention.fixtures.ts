// The 2026 judicial retention dates as the Division of Elections prints them in its 2026 Supreme
// Court judicial candidate packet (PIPE-rules-fixtures): the declaration for retention due
// Saturday, August 1, left where it falls; the last day to withdraw from the general election
// ballot, Monday, August 31; the general election, Tuesday, November 3.
import type { RulesFixture } from '../../../types.ts';
import { declarationCases, retentionContests } from './offices.ts';

const DATES = {
  year: 2026,
  general: '2026-11-03',
  closes: '2026-08-01',
  withdrawal: '2026-08-31',
} as const;

export const fixture: RulesFixture = {
  state: 'AK',
  source: {
    title:
      'Alaska Division of Elections, Filing for Office: Supreme Court Judicial Candidate Packet, 2026 (B05J-SE, Rev. 04/11/2025)',
    url: 'https://www.elections.alaska.gov/doc/forms/Updated/B05J-SE.pdf',
    retrievedOn: '2026-12-15',
    sha256: 'ac8670ecc878466c259bfe255996e03ea54a0056cdc6d0bda26eaf39e4d8c6ac',
  },
  contests: retentionContests(DATES, 'Tues., 11/03/26 GENERAL ELECTION DAY. AS 15.15.020'),
  cases: declarationCases(
    DATES,
    'Sat., 08/01/26 Filing deadline for judges seeking retention. | Mon., 08/31/26 Last day for candidates to withdraw their names from the General',
  ),
};
