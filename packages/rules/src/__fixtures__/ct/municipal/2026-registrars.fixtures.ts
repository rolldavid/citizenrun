// The registrars of voters at the November 3, 2026 state election, as the Secretary of the State's
// 2026 election calendar publishes it for municipal offices (it prints no first day for write-ins).
import type { RulesFixture } from '../../../types.ts';
import { calendarFixture } from './build.ts';
import { REGISTRAR_OFFICES } from './offices.ts';

export const fixture: RulesFixture = calendarFixture({
  id: 'ct-municipal-2026-registrars',
  source: {
    title: "Office of the Secretary of the State of Connecticut, 2026 Election Calendar (rev. 05.28.26)",
    url: 'https://portal.ct.gov/-/media/sots/electionservices/calendars/2026-elections/2026-election-calendar-122325.pdf',
    retrievedOn: '2026-12-15',
    sha256: 'c3d95d2253b1e6b9e2bbdb64b461ed19871695493eda2df2226eec5f79f1ef55',
  },
  year: 2026,
  offices: REGISTRAR_OFFICES,
  primary: '2026-08-11',
  election: '2026-11-03',
  primaryPetitionDue: '2026-06-09',
  nominatingPetitionDue: '2026-08-05',
  writeInOpens: null,
  writeInCloses: '2026-10-05',
  datesQuote: "August 11, 2026, from 6:00 a.m. to 8:00 p.m. (Tuesday) All Election Officials Primary – State, District, and Municipal Office. … 5. Election – November 3, 2026 (6:00 a.m. – 8:00 p.m.)",
  primaryQuote: "Candidates for Municipal Office … Municipal office petitions issued beginning: … day after endorsement or May 27, 2026 (earliest) … Primary petitions filed by: … June 9, 2026 (4:00 p.m.)",
  generalQuote: "Nominating petitions filed with TC by: … August 5, 2026 (4:00 p.m.) … August 5, 2026 (Wednesday) Candidates & Municipal Clerk Nominating Petitions. Last day for filing nominating petitions for state, district or municipal office with the municipal clerk. … October 5, 2026, at 4:00 p.m. (Monday) Write-In Candidates Write-In Registration – All Offices – Election. Deadline for write-in candidates for any office being contested at the November 3rd election to register as write-in candidates with Secretary of the State. (§ 9-373a)",
});
