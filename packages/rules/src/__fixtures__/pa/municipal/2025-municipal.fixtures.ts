// The Department of State's 2025 Municipal Election Calendar: the municipal primary of May 20 and
// the municipal election of November 4, 2025, with its dated entries for nomination petitions and
// papers.
import type { RulesFixture } from '../../../types.ts';
import { municipalCases, municipalContests } from './offices.ts';

const DATES = {
  primary: '2025-05-20',
  election: '2025-11-04',
  petitionsOpen: '2025-02-18',
  petitionsClose: '2025-03-11',
  petitionWithdrawal: '2025-03-26',
  papersOpen: '2025-03-12',
  papersClose: '2025-08-01',
  papersWithdrawal: '2025-08-08',
} as const;

const ELECTIONS =
  'Tuesday, May 20, 2025 Municipal Primary Municipal Primary. Polls shall remain open continuously between the hours of 7:00 AM and 8:00 PM. Tuesday, November 4, 2025 Municipal Election Municipal Election.';

export const fixture: RulesFixture = {
  state: 'PA',
  source: {
    title: 'Pennsylvania Department of State: 2025 Municipal Election Calendar',
    url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/2025/2025-municipal-election-calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '96d4feb191cffc4fd363c312b967413ae671e329b9eb95f7852c17be532ae0bd',
  },
  contests: municipalContests(2025, DATES, ELECTIONS),
  cases: municipalCases(2025, DATES, {
    elections: ELECTIONS,
    petitions:
      'Tuesday, February 18, 2025 Start of Circulation Period for Nomination Petitions First day to circulate and file nomination petitions. ... Tuesday, March 11, 2025 End of Circulation Period for and Deadline to File Nomination Petitions Last day to circulate and file nomination petitions.',
    petitionWithdrawal:
      'Wednesday, March 26, 2025 Deadline to Withdraw – Nomination Petitions Last day for candidates who have filed nomination petitions for the primary election to withdraw.',
    papersOpen:
      'Wednesday, March 12, 2025 Start of Circulation Period for Nomination Papers First day to circulate and file nomination papers nominating independent candidates of political bodies or candidates of minor political parties.',
    papersClose:
      'Friday, August 1, 2025 Deadline to Circulate and File Nomination Papers Last day to circulate and file nomination papers nominating minor political party candidates or political body candidates (including independent candidates) under the provisions of Sections 912.2 and 951 of the Election Code, 25 P.S. §§ 2872.2 and 2911.',
    papersWithdrawal:
      'Friday, August 8, 2025 Deadline to Withdraw – Nomination Papers Last day for candidates who have filed nomination papers to withdraw.',
  }),
};
