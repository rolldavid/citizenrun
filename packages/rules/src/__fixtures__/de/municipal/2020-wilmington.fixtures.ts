// The November 3, 2020 general election and its September 15 primary, at which Wilmington elected
// its mayor, council and treasurer, as the Department of Elections' 2020 election calendar
// publishes them. The calendar prints the write-in declaration's last day as Sunday, September 20,
// which 15 Del. C. § 3402(c) moves to the next day that is not a Saturday, Sunday or holiday; that
// day is left out of this case.
import type { RulesFixture } from '../../../types.ts';
import { calendarFixture } from './build.ts';

export const fixture: RulesFixture = calendarFixture({
  id: 'de-municipal-2020',
  source: {
    title: 'State of Delaware, 2020 Delaware Election Calendar',
    url: 'https://elections.delaware.gov/public/calendar/pdfs/2020ElectionCalendar.pdf',
    retrievedOn: '2026-12-16',
    sha256: '11704136a6c8484882cc64b8ebcd690db8d4c9ed819d6e1ffd49fe82531cc0a8',
  },
  year: 2020,
  primary: '2020-09-15',
  election: '2020-11-03',
  filingCloses: '2020-07-14',
  withdrawal: '2020-07-17',
  unaffiliatedDue: '2020-09-01',
  writeInCloses: null,
  datesQuote:
    'September 15, 2020 Primary Election Polls open from 7 a.m. to 8 p.m. … November 3, 2020 General Election Polls open from 7 a.m. to 8 p.m.',
  primaryQuote:
    'July 14, 2020 at 12 noon DEADLINE to file for a Statewide Office with the State Election Commissioner and for all other offices with the Department of Elections office for the county in which the candidate resides. … July 17, 2020 at 4:30 p.m. DEADLINE for filed candidates to withdraw or file for a different office without forfeiting filing fees.',
  generalQuote:
    'September 1, 2020 at 4:30 p.m. DEADLINE for unaffiliated candidates to submit sworn declaration of non-affiliation and nominating petitions. … September 20, 2020 at 4:30 p.m. DEADLINE for people to file a Write-In Candidate Declaration Form for Statewide Offices with the State Election Commissioner and for all other offices with the respective County Office in which the election is to be held.',
});
