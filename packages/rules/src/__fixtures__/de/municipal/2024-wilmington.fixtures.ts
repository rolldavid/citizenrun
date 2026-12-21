// The November 5, 2024 general election and its September 10 primary, at which Wilmington elected
// its mayor, council and treasurer, as the Department of Elections' 2024 election calendar
// publishes them. September 1, 2024 was a Sunday and Labor Day the Monday after, so the
// unaffiliated candidates' deadline moved to Tuesday, September 3 (15 Del. C. § 102).
import type { RulesFixture } from '../../../types.ts';
import { calendarFixture } from './build.ts';

export const fixture: RulesFixture = calendarFixture({
  id: 'de-municipal-2024',
  source: {
    title: 'State of Delaware, 2024 Delaware Election Calendar',
    url: 'https://elections.delaware.gov/public/calendar/pdfs/2024ElectionCalendar.pdf',
    retrievedOn: '2026-12-16',
    sha256: '1fcff1a2bdf93fe18e794b4ad60da2d4692e165e99c38f7fe4482ff7801ac115',
  },
  year: 2024,
  primary: '2024-09-10',
  election: '2024-11-05',
  filingCloses: '2024-07-09',
  withdrawal: '2024-07-12',
  unaffiliatedDue: '2024-09-03',
  writeInCloses: '2024-09-20',
  datesQuote:
    'September 10, 2024 State Primary Election Polls open from 7 a.m. to 8 p.m. … November 5, 2024 2024 General Election Polls open from 7 a.m. to 8 p.m.',
  primaryQuote:
    'July 9, 2024 at 12 noon DEADLINE to file for a statewide office with the State Election Commissioner and for all other offices with the Department of Elections office for the county in which the candidate resides. … July 12, 2024 at 4:30 p.m. DEADLINE for filed candidates to withdraw without forfeiting filing fees.',
  generalQuote:
    'September 3, 2024 at 4:30 p.m. DEADLINE for unaffiliated candidates to submit sworn declaration of non-affiliation and nominating … September 20, 2024 at 4:30 p.m. DEADLINE for a person, for the November 5, 2024 General Election, to file a Write-In Candidate Declaration Form',
});
