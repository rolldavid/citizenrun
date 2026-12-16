// The May 3, 2021 municipal election of the towns on the May date, as the Secretary of the State's
// calendar publishes it.
import type { RulesFixture } from '../../../types.ts';
import { calendarFixture } from './build.ts';
import { MAY_OFFICES } from './offices.ts';

export const fixture: RulesFixture = calendarFixture({
  id: 'ct-municipal-2021-may',
  source: {
    title: "Office of the Secretary of the State of Connecticut, May 3, 2021 Municipal Election Calendar (Rev. 12/20)",
    url: 'https://portal.ct.gov/-/media/sots/electionservices/calendars/2021election/may-2021-election-calendar.pdf',
    retrievedOn: '2026-12-15',
    sha256: 'e379116e05a4133e963c8ce0d40d3b29a9de69644162eb7acfdbd8b772863bc5',
  },
  year: 2021,
  offices: MAY_OFFICES,
  primary: '2021-03-08',
  election: '2021-05-03',
  primaryPetitionDue: '2021-02-02',
  nominatingPetitionDue: '2021-02-02',
  writeInOpens: '2021-02-02',
  writeInCloses: '2021-04-19',
  datesQuote: "MAY 3, 2021 MUNICIPAL ELECTION CALENDAR … Primary and nominating petitions filed by: February 2, 2021 (4:00 p.m.) Primary (6:00 a.m. -- 8:00 p.m.): March 8, 2021",
  primaryQuote: "FEBRUARY 2, 2021 (Tuesday) 4:00 p.m. REGISTRARS PRIMARY PETITIONS -- FILING. Primary petitions for opposition candidates of a major party for municipal offices must be submitted to respective registrars by 4:00 p.m. of this day.",
  generalQuote: "FEBRUARY 2, 2021 (Tuesday) WRITE-IN CANDIDATES WRITE-IN REGISTRATION . First day that write-in candidates for any office being contested at election, may register as write-in candidates with Secretary of the State. … FEBRUARY 2, 2021 (Tuesday) 4:00 p.m. CANDIDATES TOWN CLERK NOMINATING PETITIONS . Last day for filing with town clerk or the Secretary of the State. … APRIL 19, 2021 (Monday) 4:00 p.m. WRITE-IN CANDIDATES WRITE-IN REGISTRATION . Last day that write-in candidates for any office being contested at election may register with Secretary of the State.",
});
