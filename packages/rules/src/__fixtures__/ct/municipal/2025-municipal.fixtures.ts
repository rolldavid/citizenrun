// The November 4, 2025 municipal election, as the Secretary of the State's calendar publishes it: the
// write-in registration closes on the fourteenth day before early voting starts (October 20).
import type { RulesFixture } from '../../../types.ts';
import { calendarFixture } from './build.ts';
import { NOVEMBER_OFFICES } from './offices.ts';

export const fixture: RulesFixture = calendarFixture({
  id: 'ct-municipal-2025-november',
  source: {
    title: "Office of the Connecticut Secretary of the State, November 4, 2025, Municipal Election Calendar (10/30/2025)",
    url: 'https://portal.ct.gov/-/media/sots/electionservices/calendars/2025-election/2025-ec_12-20-24.pdf',
    retrievedOn: '2026-12-15',
    sha256: '80ca513f6123f8d031a0d493a21a84a94779a5583265f0ae53813b4c472e3f7d',
  },
  year: 2025,
  offices: NOVEMBER_OFFICES,
  primary: '2025-09-09',
  election: '2025-11-04',
  primaryPetitionDue: '2025-08-06',
  nominatingPetitionDue: '2025-08-06',
  writeInOpens: '2025-08-06',
  writeInCloses: '2025-10-06',
  datesQuote: "Nominating petitions filed by: August 6, 2025 (4:00 p.m.) Primary petitions filed by: August 6, 2025 (4:00 p.m.) Early Voting-Primary: September 2 - 7, 2025 Primary (6:00 a.m. – 8:00 p.m.): September 9, 2025 Early Voting -Election: October 20 - November 2, 2025 General Election: November 4, 2025",
  primaryQuote: "August 6, 2025 (Wednesday at 4:00 p.m.) Registrars Primary Petitions – Filing. Primary petitions for opposition candidates of a major party for municipal offices must be submitted to respective registrars by 4:00 p.m. of this day.",
  generalQuote: "Write-In Registration. First day that write-in candidates for any office being contested at election, may register as write-in candidates with Secretary of the State. (Sec. 9-373a) August 6, 2025 … Nominating petitions filed by: August 6, 2025 (4:00 p.m.) … October 6, 2025 (Monday at 4:00 p.m.) Write-In Candidates Write-In Registration. Last day that write-in candidates for any office being contested at election may register with Secretary of the State.",
});
