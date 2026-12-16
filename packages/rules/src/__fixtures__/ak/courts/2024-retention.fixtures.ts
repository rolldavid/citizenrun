// The 2024 judicial retention dates as the Division of Elections printed them in its 2024 Supreme
// Court judicial candidate packet (an archived copy of the Division's own file, whose address now
// serves the 2026 packet; D-955): the declaration for retention due Thursday, August 1; the last
// day to withdraw from the general election ballot, Monday, September 2; the general election,
// Tuesday, November 5.
import type { RulesFixture } from '../../../types.ts';
import { declarationCases, retentionContests } from './offices.ts';

const DATES = {
  year: 2024,
  general: '2024-11-05',
  closes: '2024-08-01',
  withdrawal: '2024-09-02',
} as const;

export const fixture: RulesFixture = {
  state: 'AK',
  source: {
    title:
      'Alaska Division of Elections, Filing for Office: Supreme Court Judicial Candidate Packet, 2024 (B05J-SE, Rev. 03/14/2023; web.archive.org capture 20240613082854)',
    url: 'https://www.elections.alaska.gov/doc/forms/Updated/B05J-SE.pdf',
    retrievedOn: '2026-12-15',
    sha256: '3c085f81b5f0e47723595385594fc2c41263352350945289329e61917fd80989',
  },
  contests: retentionContests(DATES, 'Tues., 11/05/24 GENERAL ELECTION DAY. AS 15.15.020'),
  cases: declarationCases(
    DATES,
    'Thur., 08/01/24 Filing deadline for judges seeking retention. | Mon., 09/02/24 Last day for candidates to withdraw their names from the General',
  ),
};
