// The school board election of Tuesday, May 12, 2026 (the second Tuesday of May, 14 Del. C. § 1072(c)) and its
// notice of candidacy, due by 4:30 p.m. on Friday, March 6 (the first Friday in March, § 1075(a)(1)a.), as the
// Department of Elections' 2026 election calendar publishes them.
import type { RulesFixture } from '../../../types.ts';
import { schoolFixture } from './build.ts';

export const fixture: RulesFixture = schoolFixture({
  id: 'de-schools-2026',
  source: {
    title: 'State of Delaware, 2026 Delaware Election Calendar',
    url: 'https://elections.delaware.gov/public/calendar/pdfs/2026ElectionCalendar.pdf',
    retrievedOn: '2026-12-16',
    sha256: '52ce2d3a1d551830d929d9354f4be55d576ae6ed110e14dde560b3f4b8071775',
  },
  year: 2026,
  election: '2026-05-12',
  filingCloses: '2026-03-06',
  electionQuote: 'May 12, 2026 School Board Elections Polls open from 7 a.m. to 8 p.m.',
  filingQuote:
    'March 6, 2026 at 4:30 p.m. DEADLINE for candidates for school board elections to file notice of candidacy.',
});
