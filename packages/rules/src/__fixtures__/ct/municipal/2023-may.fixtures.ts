// The May 1, 2023 municipal election of the towns on the May date, as the Secretary of the State's
// calendar publishes it.
import type { RulesFixture } from '../../../types.ts';
import { calendarFixture } from './build.ts';
import { MAY_OFFICES } from './offices.ts';

export const fixture: RulesFixture = calendarFixture({
  id: 'ct-municipal-2023-may',
  source: {
    title: "Office of the Secretary of the State of Connecticut, May 1, 2023 Municipal Election Calendar (Rev. 12/22)",
    url: 'https://portal.ct.gov/-/media/sots/electionservices/2023/2023-election-calendar/2023-may-election-calendar.pdf',
    retrievedOn: '2026-12-15',
    sha256: 'dc3e9cbae37e67a7044c57452a4b3939c674ac7c21248b8682153d44bf04e94f',
  },
  year: 2023,
  offices: MAY_OFFICES,
  primary: '2023-03-06',
  election: '2023-05-01',
  primaryPetitionDue: '2023-01-31',
  nominatingPetitionDue: '2023-01-31',
  writeInOpens: '2023-01-31',
  writeInCloses: '2023-04-17',
  datesQuote: "MAY 1, 2023 MUNICIPAL ELECTION CALENDAR … Primary and nominating petitions filed by: January 31, 2023 (4:00 p.m.) Primary (6:00 a.m. -- 8:00 p.m.): March 6, 2023",
  primaryQuote: "JANUARY 31, 2023 (Tuesday) 4:00 p.m. REGISTRARS PRIMARY PETITIONS -- FILING. Primary petitions for opposition candidates of a major party for municipal offices must be submitted to respective registrars by 4:00 p.m. of this day.",
  generalQuote: "JANUARY 31, 2023 (Tuesday) WRITE-IN CANDIDATES WRITE-IN REGISTRATION. First day that write-in candidates for any office being contested at election, may register as write-in candidates with Secretary of the State. … JANUARY 31, 2023 (Tuesday) 4:00 p.m. CANDIDATES TOWN CLERK NOMINATING PETITIONS . Last day for filing with town clerk or the Secretary of the State. … APRIL 17, 2023 (Monday) 4:00 p.m. WRITE-IN CANDIDATES WRITE-IN REGISTRATION. Last day that write-in candidates for any office being contested at election may register with Secretary of the State.",
});
