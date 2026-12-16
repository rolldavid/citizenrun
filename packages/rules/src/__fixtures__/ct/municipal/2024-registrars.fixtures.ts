// The registrars of voters at the November 5, 2024 state election, as the Secretary of the State's
// state election calendar publishes it for municipal offices.
import type { RulesFixture } from '../../../types.ts';
import { calendarFixture } from './build.ts';
import { REGISTRAR_OFFICES } from './offices.ts';

export const fixture: RulesFixture = calendarFixture({
  id: 'ct-municipal-2024-registrars',
  source: {
    title: "Office of the Secretary of the State of Connecticut, November 5, 2024, State Election Calendar (5/9/2024)",
    url: 'https://portal.ct.gov/-/media/sots/electionservices/calendars/2024-election/2024-ec_5-9-24.pdf',
    retrievedOn: '2026-12-15',
    sha256: '274ff9fd232d82948d620901dbe2989ee1e1ad10fb143d682973891ae926fd09',
  },
  year: 2024,
  offices: REGISTRAR_OFFICES,
  primary: '2024-08-13',
  election: '2024-11-05',
  primaryPetitionDue: '2024-06-11',
  nominatingPetitionDue: '2024-08-07',
  writeInOpens: '2024-08-07',
  writeInCloses: '2024-10-07',
  datesQuote: "Primary (6:00 a.m. – 8:00 p.m.): August 13, 2024 … Election day (6:00 a.m. – 8:00 p.m.): November 5, 2024",
  primaryQuote: "JUNE 11, 2024 (Tuesday) 4:00 p.m. REGISTRARS PRIMARY PETITIONS – FILING. Primary petitions for opposition candidates of a major party for municipal offices must be submitted to respective registrars by 4:00 p.m. of the sixty-third day preceding the primary.",
  generalQuote: "AUGUST 7, 2024 (Wednesday) 4:00 p.m. CANDIDATES TOWN CLERK NOMINATING PETITIONS. Last day for filing with town clerk nominating petitions for state, district or municipal office. Deadline 4:00 p.m. … AUGUST 7, 2024 (Wednesday) WRITE-IN CANDIDATES WRITE-IN REGISTRATION – ALL OFFICES EXCEPT PRESIDENT. First day that write-in candidates for any office being contested at November 5, 2024, election, except president, may register as write-in candidates with Secretary of the State. … OCTOBER 7, 2024 (Monday) 4:00 p.m. WRITE-IN CANDIDATES WRITE-IN REGISTRATION – ALL CANDIDATES. Last day that write-in candidates for any office being contested at election may register with Secretary of the State.",
});
