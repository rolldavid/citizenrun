// The school board election of Tuesday, May 10, 2022 (the second Tuesday of May, 14 Del. C. § 1072(c)) and its
// notice of candidacy, due by 4:30 p.m. on Friday, March 4 (the first Friday in March, § 1075(a)(1)a.), as the
// Department of Elections' 2022 election calendar publishes them.
import type { RulesFixture } from '../../../types.ts';
import { schoolFixture } from './build.ts';

export const fixture: RulesFixture = schoolFixture({
  id: 'de-schools-2022',
  source: {
    title: 'State of Delaware, 2022 Delaware Election Calendar',
    url: 'https://elections.delaware.gov/public/calendar/pdfs/2022ElectionCalendar.pdf',
    retrievedOn: '2026-12-16',
    sha256: '071253fa9b725d6044de0e024a998382173c0243b89027a249a930a28effac11',
  },
  year: 2022,
  election: '2022-05-10',
  filingCloses: '2022-03-04',
  electionQuote: 'May 10, 2022 School Board Elections Polls open from 7 a.m. to 8 p.m.',
  filingQuote:
    'March 4, 2022 4:30 p.m. DEADLINE for candidates for school board elections to file notice of candidacy.',
});
