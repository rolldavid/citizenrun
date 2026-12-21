// The November 8, 2016 general election and its September 13 primary, at which Wilmington elected
// its mayor, council and treasurer, as the Department of Elections' 2016 election calendar
// publishes them.
import type { RulesFixture } from '../../../types.ts';
import { calendarFixture } from './build.ts';

export const fixture: RulesFixture = calendarFixture({
  id: 'de-municipal-2016',
  source: {
    title: 'State of Delaware, 2016 Delaware Election Calendar (revised 2/17/2016)',
    url: 'https://elections.delaware.gov/public/calendar/pdfs/2016ElectionCalendar.pdf',
    retrievedOn: '2026-12-16',
    sha256: '9ef407b17026df2a4445e5288846c4b1cdad36fa29e8b1a57b02c4803c4a6f91',
  },
  year: 2016,
  primary: '2016-09-13',
  election: '2016-11-08',
  filingCloses: '2016-07-12',
  withdrawal: '2016-07-15',
  unaffiliatedDue: '2016-09-01',
  writeInCloses: '2016-09-30',
  datesQuote:
    'September 13, 2016 Primary Election Polls open from 7 a.m. to 8 p.m. … November 8, 2016 General Election Polls open from 7:00 a.m. to 8:00 p.m.',
  primaryQuote:
    'July 12, 2016 at 12 Noon DEADLINE to file for a Statewide Office with the State Election Commissioner and for all other offices with the Department of Elections. 3101(1) 3106 July 15, 2016 at 4:30 p.m. DEADLINE for filed candidates to withdraw or file for a different office without forfeiting filing fees.',
  generalQuote:
    'September 1, 2016 at 4:30 p.m. Filing deadline for sworn declaration of non-affiliation and nominating petitions for unaffiliated candidates. … September 30, 2016 at 4:30 p.m. DEADLINE to file a Write In Candidate Declaration Form for Statewide Offices with the State Election Commissioner and for all other candidates with the Department of Elections.',
});
