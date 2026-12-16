// The 2024-11-05 state election, as the Secretary of the State's 2024 state election calendar
// publishes the deadlines of candidates who are not a party's nominee (PIPE-rules-fixtures):
// nominating petitions filed with the town clerk by 4:00 p.m. on August 7 (with the Secretary by
// July 31), and the write-in registration with the Secretary from August 7 to 4:00 p.m. on
// October 7. One case per office on the 2024 ballot.
import type { RulesFixture } from '../../../types.ts';
import { ASSEMBLY, US_HOUSE, US_SENATE, caseKey } from './offices.ts';

const SOURCE = {
  title:
    'Office of the Secretary of the State of Connecticut, November 5, 2024, State Election Calendar (5/9/2024)',
  url: 'https://portal.ct.gov/-/media/sots/electionservices/calendars/2024-election/2024-ec_5-9-24.pdf',
  retrievedOn: '2026-12-15',
  sha256: '274ff9fd232d82948d620901dbe2989ee1e1ad10fb143d682973891ae926fd09',
} as const;

const QUOTE =
  'AUGUST 7, 2024 (Wednesday) 4:00 p.m. CANDIDATES TOWN CLERK NOMINATING PETITIONS. Last day for filing with town clerk nominating petitions for state, district or municipal office. Deadline 4:00 p.m. … AUGUST 7, 2024 (Wednesday) WRITE-IN CANDIDATES WRITE-IN REGISTRATION – ALL OFFICES EXCEPT PRESIDENT. First day that write-in candidates for any office being contested at November 5, 2024, election, except president, may register as write-in candidates with Secretary of the State. … OCTOBER 7, 2024 (Monday) 4:00 p.m. WRITE-IN CANDIDATES WRITE-IN REGISTRATION – ALL CANDIDATES. Last day that write-in candidates for any office being contested at election may register with Secretary of the State.';

const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'CT',
  source: SOURCE,
  contests: [],
  cases: [US_SENATE, US_HOUSE, ...ASSEMBLY].map((office) => ({
    id: `ct-statewide-2024-general-${caseKey(office)}`,
    office,
    contest: GENERAL,
    expect: [
      {
        track: 'independent' as const,
        petitionDue: '2024-08-07',
        closesOn: '2024-08-07',
        closesTime: '16:00',
      },
      {
        track: 'write_in' as const,
        opensOn: '2024-08-07',
        closesOn: '2024-10-07',
        closesTime: '16:00',
      },
    ],
    quote: QUOTE,
  })),
};
