// The school board election of Tuesday, May 9, 2023 (the second Tuesday of May, 14 Del. C. § 1072(c)) and its
// notice of candidacy, due by 4:30 p.m. on Friday, March 3 (the first Friday in March, § 1075(a)(1)a.), as the
// Department of Elections' 2023 election calendar publishes them.
import type { RulesFixture } from '../../../types.ts';
import { schoolFixture } from './build.ts';

export const fixture: RulesFixture = schoolFixture({
  id: 'de-schools-2023',
  source: {
    title: 'State of Delaware, 2023 Delaware Election Calendar',
    url: 'https://elections.delaware.gov/public/calendar/pdfs/2023ElectionCalendar.pdf',
    retrievedOn: '2026-12-16',
    sha256: 'd0732ccf9bc0157d0fbe152ee0e09b57fe3c42b49580af0a8dad27ae639a292a',
  },
  year: 2023,
  election: '2023-05-09',
  filingCloses: '2023-03-03',
  electionQuote: 'May 9, 2023 School Board Elections Polls open from 7:00 a.m. to 8:00 p.m.',
  filingQuote:
    'March 3, 2023 4:30 p.m. DEADLINE for candidates for school board elections to file notice of candidacy, and to file proof that their background check has been requested under § 309 of Title 31 of the Delaware Code.',
});
