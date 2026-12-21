// The school board election of Tuesday, May 13, 2025 (the second Tuesday of May, 14 Del. C. § 1072(c)) and its
// notice of candidacy, due by 4:30 p.m. on Friday, March 7 (the first Friday in March, § 1075(a)(1)a.), as the
// Department of Elections' 2025 election calendar publishes them.
import type { RulesFixture } from '../../../types.ts';
import { schoolFixture } from './build.ts';

export const fixture: RulesFixture = schoolFixture({
  id: 'de-schools-2025',
  source: {
    title: 'State of Delaware, 2025 Delaware Election Calendar',
    url: 'https://elections.delaware.gov/public/calendar/pdfs/2025ElectionCalendar.pdf',
    retrievedOn: '2026-12-16',
    sha256: '964bd15c960c97cc320d79701bd985197a35898135d2a160095585328bfde5a2',
  },
  year: 2025,
  election: '2025-05-13',
  filingCloses: '2025-03-07',
  electionQuote: 'May 13, 2025 School Board Elections Polls open from 7:00 a.m. to 8:00 p.m.',
  filingQuote:
    'March 7, 2025 4:30 p.m. DEADLINE for candidates for school board elections to file notice of candidacy, and to file proof that their background check has been requested under § 309 of Title 31 of the Delaware Code.',
});
