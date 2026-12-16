// The November 7, 2023 municipal election, as the Secretary of the State's calendar publishes it.
import type { RulesFixture } from '../../../types.ts';
import { calendarFixture } from './build.ts';
import { NOVEMBER_OFFICES } from './offices.ts';

export const fixture: RulesFixture = calendarFixture({
  id: 'ct-municipal-2023-november',
  source: {
    title: "Office of the Secretary of the State of Connecticut, November 7, 2023 Municipal Election Calendar (Rev. 11/22)",
    url: 'https://portal.ct.gov/-/media/sots/electionservices/2023/2023-election-calendar/2023---november-election-calendar.pdf',
    retrievedOn: '2026-12-15',
    sha256: 'c6422e68acd0e1d312dc6dab0c8e73baf0156634884c96546d7229e4801bf2d0',
  },
  year: 2023,
  offices: NOVEMBER_OFFICES,
  primary: '2023-09-12',
  election: '2023-11-07',
  primaryPetitionDue: '2023-08-09',
  nominatingPetitionDue: '2023-08-09',
  writeInOpens: '2023-08-09',
  writeInCloses: '2023-10-24',
  datesQuote: "NOVEMBER 7, 2023 MUNICIPAL ELECTION CALENDAR … Nominating petitions filed by: August 9, 2023 (4:00 p.m.) Primary petitions filed by: August 9, 2023 (4:00 p.m.) Primary (6:00 a.m. -- 8:00 p.m.): September 12, 2023",
  primaryQuote: "AUGUST 9, 2023 (Wednesday) 4:00 p.m. REGISTRARS PRIMARY PETITIONS -- FILING. Primary petitions for opposition candidates of a major party for municipal offices must be submitted to respective registrars by 4:00 p.m. of this day.",
  generalQuote: "AUGUST 9, 2023 (Wednesday) WRITE-IN CANDIDATES WRITE-IN REGISTRATION . First day that write-in candidates for any office being contested at election, may register as write-in candidates with Secretary of the State. … AUGUST 9, 2023 (Wednesday) TOWN CLERK NOMINATING PETITIONS. Last day for filing with town clerk or the Secretary of the State. Deadline 4:00 p.m. … OCTOBER 24, 2023 (Tuesday) 4:00 p.m. WRITE-IN CANDIDATES WRITE-IN REGISTRATION . Last day that write-in candidates for any office being contested at election may register with Secretary of the State.",
});
