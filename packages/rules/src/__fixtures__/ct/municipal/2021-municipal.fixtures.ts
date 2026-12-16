// The November 2, 2021 municipal election, as the Secretary of the State's calendar publishes it: the
// primary moved from September 7 to September 14 under Conn. Gen. Stat. § 9-376, and the primary
// petitions counted from the day it was held.
import type { RulesFixture } from '../../../types.ts';
import { calendarFixture } from './build.ts';
import { NOVEMBER_OFFICES } from './offices.ts';

export const fixture: RulesFixture = calendarFixture({
  id: 'ct-municipal-2021-november',
  source: {
    title: "Office of the Secretary of the State of Connecticut, November 2, 2021 Municipal Election Calendar (Rev. 1/14/21)",
    url: 'https://portal.ct.gov/-/media/sots/electionservices/calendars/2021election/2021---nov-calendar.pdf',
    retrievedOn: '2026-12-15',
    sha256: '44c6dda2adf88b84a36f19c34a54c1ab113a39ab5af8c6415ee033e3f9069eb9',
  },
  year: 2021,
  offices: NOVEMBER_OFFICES,
  primary: '2021-09-14',
  election: '2021-11-02',
  primaryPetitionDue: '2021-08-11',
  nominatingPetitionDue: '2021-08-04',
  writeInOpens: '2021-08-04',
  writeInCloses: '2021-10-19',
  datesQuote: "NOVEMBER 2, 2021 MUNICIPAL ELECTION CALENDAR … Primary petitions filed by: August 11, 2021 (4:00 p.m.) Primary (6:00 a.m. -- 8:00 p.m.): September 14, 2021 … Primary Day moved from September 7, 2021 to September 14, 2021. “If the day fixed for any primary falls on the Tuesday immediately following Labor Day, the primary shall be held on the next succeeding Tuesday.” (Sec. 9-376).",
  primaryQuote: "AUGUST 11, 2021 (Wednesday) 4:00 p.m. REGISTRARS PRIMARY PETITIONS -- FILING. Primary petitions for opposition candidates of a major party for municipal offices must be submitted to respective registrars by 4:00 p.m. of this day.",
  generalQuote: "AUGUST 4, 2021 (Wednesday) WRITE-IN CANDIDATES WRITE-IN REGISTRATION . First day that write-in candidates for any office being contested at election, may register as write-in candidates with Secretary of the State. … AUGUST 4, 2021 (Wednesday) TOWN CLERK NOMINATING PETITIONS. Last day for filing with town clerk or the Secretary of the State. Deadline 4:00 p.m. … OCTOBER 19, 2021 (Tuesday) 4:00 p.m. WRITE-IN CANDIDATES WRITE-IN REGISTRATION . Last day that write-in candidates for any office being contested at election may register with Secretary of the State.",
});
