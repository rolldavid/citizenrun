// The May 5, 2025 municipal election of the towns on the May date, as the Secretary of the State's
// calendar publishes it. The calendar prints the write-in registration's last day as Sunday, April 6,
// the day § 9-373a's arithmetic gives before Conn. Gen. Stat. § 9-2 moves it to the day following; its
// May 3, 2027 calendar applies § 9-2 to the same day. That day is left out of this case (the family
// record says why); the first day is kept.
import type { RulesFixture } from '../../../types.ts';
import { calendarFixture } from './build.ts';
import { MAY_OFFICES } from './offices.ts';

export const fixture: RulesFixture = calendarFixture({
  id: 'ct-municipal-2025-may',
  source: {
    title: "Office of the Secretary of the State of Connecticut, May 5, 2025, Municipal Election Calendar",
    url: 'https://portal.ct.gov/-/media/sots/electionservices/calendars/2025-election/may-2025-municipal-election-calendar---final.pdf',
    retrievedOn: '2026-12-15',
    sha256: '016d01760d836b883a9acbd4e70ccd549ad66e2213b6d336a4c21dcfcd2d5c3b',
  },
  year: 2025,
  offices: MAY_OFFICES,
  primary: '2025-03-10',
  election: '2025-05-05',
  primaryPetitionDue: '2025-02-04',
  nominatingPetitionDue: '2025-02-04',
  writeInOpens: '2025-02-04',
  writeInCloses: null,
  datesQuote: "Primary and nominating petitions filed by: February 4, 2025 (4:00 p.m.) Primary (6:00 a.m. -- 8:00 p.m.): March 10, 2025 … May 5, 2025 – Election Day May 5, 2025 (Monday) All Election Officials Hours of Voting.",
  primaryQuote: "February 4, 2025 (Tuesday) 4:00 p.m. Registrars Municipal Clerk Registrars Primary Petitions – Filing. Primary petitions for opposition candidates of a major party for municipal offices must be submitted to respective registrars by 4:00 p.m. of this day.",
  generalQuote: "February 4, 2025 (Tuesday) Write-In Candidates Write-In Registration. First day write-in candidates for any office being contested at election may register as write-in candidates with the Secretary of the State. … February 4, 2025 (Tuesday) Candidates Town Clerk Nominating Petitions. Last day for filing with town clerk or the Secretary of the State. Deadline 4:00 p.m.",
});
