// The registrars of voters at the November 8, 2022 state election, as the Secretary of the State's
// state election calendar publishes it for municipal offices.
import type { RulesFixture } from '../../../types.ts';
import { calendarFixture } from './build.ts';
import { REGISTRAR_OFFICES } from './offices.ts';

export const fixture: RulesFixture = calendarFixture({
  id: 'ct-municipal-2022-registrars',
  source: {
    title: "Office of the Secretary of the State of Connecticut, November 8, 2022 State Election Calendar (Rev. 12/21)",
    url: 'https://portal.ct.gov/-/media/sots/electionservices/calendars/2022-election/2022-election-calendar.pdf',
    retrievedOn: '2026-12-15',
    sha256: '1cc940aacd9f6d4b25d9147811999b23e6a300a7d72fde302e3a26a67ce9aadd',
  },
  year: 2022,
  offices: REGISTRAR_OFFICES,
  primary: '2022-08-09',
  election: '2022-11-08',
  primaryPetitionDue: '2022-06-07',
  nominatingPetitionDue: '2022-08-10',
  writeInOpens: '2022-08-10',
  writeInCloses: '2022-10-25',
  datesQuote: "Primary (6:00 a.m. - 8:00 p.m.): August 9, 2022 … 4. ELECTION -- November 8, 2022 (6:00 a.m. - 8:00 p.m.) Governor and Lieutenant Governor, U.S. Senator, Representative in Congress, State Senator, State Representative, Secretary of the State, Treasurer, Comptroller, Attorney General, Judge of Probate and Registrar of Voters",
  primaryQuote: "JUNE 7, 2022 (Tuesday) 4:00 p.m. REGISTRARS PRIMARY PETITIONS – FILING – MUNICIPAL OFFICE . Primary petitions for opposition candidates of a major party for municipal offices must be submitted to respective registrars by 4:00 p.m.",
  generalQuote: "AUGUST 10, 2022 (Wednesday) 4:00 p.m. CANDIDATES / TOWN CLERK NOMINATING PETITIONS. Last day for filing with town clerk or the Secretary of the State nominating petitions for state, district or municipal office. Deadline 4:00 p.m. … AUGUST 10, 2022 (Wednesday) WRITE-IN CANDIDATES WRITE-IN REGISTRATION -- ALL OFFICES - ELECTION. First day that write-in candidates for any office being contested at November 8TH election may register as write-in candidates with Secretary of the State. … OCTOBER 25, 2022 (Tuesday) 4:00 p.m. WRITE-IN CANDIDATES WRITE-IN REGISTRATION -- ALL CANDIDATES - ELECTION. Last day that write-in candidates for any office being contested at election may register with Secretary of the State.",
});
