// The 2022-11-08 state election, as the Secretary of the State's 2022 state election calendar
// publishes the deadlines of candidates who are not a party's nominee (PIPE-rules-fixtures):
// nominating petitions filed with the town clerk or the Secretary by 4:00 p.m. on August 10, and the
// write-in registration with the Secretary from August 10 to 4:00 p.m. on October 25 (the fourteenth
// day before the election, before early voting began). One case per office on the 2022 ballot.
import type { RulesFixture } from '../../../types.ts';
import { ASSEMBLY, OFFICERS, US_HOUSE, US_SENATE, caseKey } from './offices.ts';

const SOURCE = {
  title:
    'Office of the Secretary of the State of Connecticut, November 8, 2022 State Election Calendar (Rev. 12/21)',
  url: 'https://portal.ct.gov/-/media/sots/electionservices/calendars/2022-election/2022-election-calendar.pdf',
  retrievedOn: '2026-12-15',
  sha256: '1cc940aacd9f6d4b25d9147811999b23e6a300a7d72fde302e3a26a67ce9aadd',
} as const;

const QUOTE =
  'AUGUST 10, 2022 (Wednesday) 4:00 p.m. CANDIDATES / TOWN CLERK NOMINATING PETITIONS. Last day for filing with town clerk or the Secretary of the State nominating petitions for state, district or municipal office. Deadline 4:00 p.m. … AUGUST 10, 2022 (Wednesday) WRITE-IN CANDIDATES WRITE-IN REGISTRATION -- ALL OFFICES - ELECTION. First day that write-in candidates for any office being contested at November 8TH election may register as write-in candidates with Secretary of the State. … OCTOBER 25, 2022 (Tuesday) 4:00 p.m. WRITE-IN CANDIDATES WRITE-IN REGISTRATION -- ALL CANDIDATES - ELECTION. Last day that write-in candidates for any office being contested at election may register with Secretary of the State.';

const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'CT',
  source: SOURCE,
  contests: [],
  cases: [...OFFICERS, US_SENATE, US_HOUSE, ...ASSEMBLY].map((office) => ({
    id: `ct-statewide-2022-general-${caseKey(office)}`,
    office,
    contest: GENERAL,
    expect: [
      {
        track: 'independent' as const,
        petitionDue: '2022-08-10',
        closesOn: '2022-08-10',
        closesTime: '16:00',
      },
      {
        track: 'write_in' as const,
        opensOn: '2022-08-10',
        closesOn: '2022-10-25',
        closesTime: '16:00',
      },
    ],
    quote: QUOTE,
  })),
};
