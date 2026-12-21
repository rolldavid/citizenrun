// The judges of probate at the 2018-08-14 primary and the 2018-11-06 state election, as the Secretary of the State's 2018 state election calendar publishes them: the deadlines of candidates who are
// not a party's nominee, the nominating petition (§ 9-453i) and the write-in registration
// (§ 9-373a), the same for a district of several towns and of one town.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2018 } from './calendars.ts';
import { PROBATE_OFFICES, caseKey } from './offices.ts';

const QUOTE =
  'AUGUST 8, 2018 (Wednesday) 4:00 p.m. CANDIDATES / TOWN CLERK NOMINATING PETITIONS. Last day for filing with town clerk or the Secretary of the State nominating petitions for state, district or municipal office. Deadline 4:00 p.m. … AUGUST 8, 2018 (Wednesday) WRITE-IN CANDIDATES WRITE-IN REGISTRATION -- ALL OFFICES - ELECTION. First day that write-in candidates for any office being contested at November 6TH election may register as write-in candidates with Secretary of the State. … OCTOBER 23, 2018 (Tuesday) 4:00 p.m. WRITE-IN CANDIDATES WRITE-IN REGISTRATION -- ALL CANDIDATES - ELECTION. Last day that write-in candidates for any office being contested at election may register with Secretary of the State.';

export const fixture: RulesFixture = {
  state: 'CT',
  source: CALENDAR_2018,
  contests: [],
  cases: PROBATE_OFFICES.map((office) => ({
    id: `ct-court-2018-general-${caseKey(office)}`,
    office,
    contest: { date: '2018-11-06', kind: 'general' as const, party: null },
    expect: [
      {
        track: 'independent' as const,
        petitionDue: '2018-08-08',
        closesOn: '2018-08-08',
        closesTime: '16:00',
      },
      {
        track: 'write_in' as const,
          opensOn: '2018-08-08',
          closesOn: '2018-10-23',
        closesTime: '16:00',
      },
    ],
    quote: QUOTE,
  })),
};
