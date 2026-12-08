// The Erie County Board of Elections' 2026 State and Local Political Calendar: the primary and
// general election and the designating, opportunity to ballot and independent petition dates, for
// the town offices' first even-year election, with the one-time designating
// window of 2026.
import type { RulesFixture } from '../../../types.ts';
import { partisanCases, partisanContests } from './offices.ts';

const DATES = {
  primary: '2026-06-23',
  general: '2026-11-03',
  designatingSigning: '2026-02-24',
  designatingOpens: '2026-03-30',
  designatingCloses: '2026-04-06',
  otbSigning: '2026-03-21',
  otbCloses: '2026-04-09',
  independentSigning: '2026-04-14',
  independentOpens: '2026-05-19',
  independentCloses: '2026-05-26',
} as const;

const QUOTES = {
  elections: 'Primary Election- June 23 General Election- November 3',
  designating:
    'Feb 24 First day for signing designating petitions. §6-134(4) Mar 30 - Apr 6 Dates for filing designating petitions. §6-158(1)',
  otb: 'Mar 21 First day for signing OTB petitions. §6-164 Apr 9 Last day to file OTB petitions. §6-158(4)',
  independent:
    'Apr 14 First day for signing independent nominating petitions. §6-138(4) May 19-26 Dates for filing independent nominating petitions. §6-158(9)',
} as const;

export const fixture: RulesFixture = {
  state: 'NY',
  source: {
    title: 'Erie County Board of Elections: 2026 State and Local Political Calendar',
    url: 'https://elections.erie.gov/pdfs/2026%20Political%20Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'c228b43cfaf7eace877c335f2721c0f2aaaf0137544d2e8db4376e1d89c1de65',
  },
  contests: partisanContests(2026, DATES, QUOTES.elections, ['townSupervisor', 'townClerk']),
  cases: partisanCases(2026, DATES, QUOTES, ['townSupervisor', 'townClerk']),
};
