// The Erie County Board of Elections' 2023 State and Local Political Calendar: the primary and
// general election and the designating, opportunity to ballot and independent petition dates, for
// the town offices elected in odd years before the even-year act and the
// additional council election of 2003 and every twentieth year after.
import type { RulesFixture } from '../../../types.ts';
import { partisanCases, partisanContests } from './offices.ts';

const DATES = {
  primary: '2023-06-27',
  general: '2023-11-07',
  designatingSigning: '2023-02-28',
  designatingOpens: '2023-04-03',
  designatingCloses: '2023-04-06',
  otbSigning: '2023-03-21',
  otbCloses: '2023-04-13',
  independentSigning: '2023-04-18',
  independentOpens: '2023-05-23',
  independentCloses: '2023-05-30',
} as const;

const QUOTES = {
  elections: 'Primary Election- June 27 General Election- November 7',
  designating:
    'Feb 28 First day for signing designating petitions. §6-134(4) Apr 3-6 Dates for filing designating petitions. §6-158(1)',
  otb: 'Mar 21 First day for signing OTB petitions. §6-164 Apr 13 Last day to file OTB petitions. §6-158(4)',
  independent:
    'Apr 18 First day for signing independent nominating petitions. §6-138(4) May 23-30 Dates for filing independent nominating petitions. §6-158(9)',
} as const;

export const fixture: RulesFixture = {
  state: 'NY',
  source: {
    title: 'Erie County Board of Elections: 2023 State and Local Political Calendar',
    url: 'https://elections.erie.gov/pdfs/2023%20Political%20Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '0ef95895c27b976a3b5b6617d315e471dc4723ed24ccb9cb3b72eed48c8abb10',
  },
  contests: partisanContests(2023, DATES, QUOTES.elections, ['townSupervisor', 'townClerk', 'nycCouncil']),
  cases: partisanCases(2023, DATES, QUOTES, ['townSupervisor', 'townClerk', 'nycCouncil']),
};
