// The school board election of Tuesday, May 14, 2024 (the second Tuesday of May, 14 Del. C. § 1072(c)) and its
// notice of candidacy, due by 4:30 p.m. on Friday, March 1 (the first Friday in March, § 1075(a)(1)a.), as the
// Department of Elections' 2024 election calendar publishes them.
import type { RulesFixture } from '../../../types.ts';
import { schoolFixture } from './build.ts';

export const fixture: RulesFixture = schoolFixture({
  id: 'de-schools-2024',
  source: {
    title: 'State of Delaware, 2024 Delaware Election Calendar',
    url: 'https://elections.delaware.gov/public/calendar/pdfs/2024ElectionCalendar.pdf',
    retrievedOn: '2026-12-16',
    sha256: '1fcff1a2bdf93fe18e794b4ad60da2d4692e165e99c38f7fe4482ff7801ac115',
  },
  year: 2024,
  election: '2024-05-14',
  filingCloses: '2024-03-01',
  electionQuote: 'May 14, 2024 School Board Elections Polls open from 7 a.m. to 8 p.m.',
  filingQuote:
    'March 1, 2024 at 4:30 p.m. DEADLINE for candidates for school board elections to file notice of candidacy.',
});
