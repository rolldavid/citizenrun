// The Erie County Board of Elections' 2025 State and Local Political Calendar: the primary and
// general election and the designating, opportunity to ballot and independent petition dates, for
// the town offices' transition election and New York City's citywide
// offices and council.
import type { RulesFixture } from '../../../types.ts';
import { partisanCases, partisanContests } from './offices.ts';

const DATES = {
  primary: '2025-06-24',
  general: '2025-11-04',
  designatingSigning: '2025-02-25',
  designatingOpens: '2025-03-31',
  designatingCloses: '2025-04-03',
  otbSigning: '2025-03-18',
  otbCloses: '2025-04-10',
  independentSigning: '2025-04-15',
  independentOpens: '2025-05-20',
  independentCloses: '2025-05-27',
} as const;

const QUOTES = {
  elections: 'Primary Election- June 24 General Election- November 4',
  designating:
    'Feb 25 First day for signing designating petitions. §6-134(4) Mar 31 - Apr 3 Dates for filing designating petitions. §6-158(1)',
  otb: 'Mar 18 First day for signing OTB petitions. §6-164 Apr 10 Last day to file OTB petitions. §6-158(4)',
  independent:
    'Apr 15 First day for signing independent nominating petitions. §6-138(4) May 20-27 Dates for filing independent nominating petitions. §6-158(9)',
} as const;

export const fixture: RulesFixture = {
  state: 'NY',
  source: {
    title: 'Erie County Board of Elections: 2025 State and Local Political Calendar',
    url: 'https://elections.erie.gov/pdfs/2025%20Political%20Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'e0139ffa4e202739622338334568aa020a27bac5bad7103a8256debf7c784c06',
  },
  contests: partisanContests(2025, DATES, QUOTES.elections, ['townSupervisor', 'townClerk', 'nycMayor', 'nycComptroller', 'nycCouncil']),
  cases: partisanCases(2025, DATES, QUOTES, ['townSupervisor', 'townClerk', 'nycMayor', 'nycComptroller', 'nycCouncil']),
};
