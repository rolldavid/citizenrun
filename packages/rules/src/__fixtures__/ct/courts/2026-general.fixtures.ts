// The judges of probate at the 2026-08-11 primary and the 2026-11-03 state election, as the Secretary of the State's 2026 election calendar publishes them: the deadlines of candidates who are
// not a party's nominee, the nominating petition (§ 9-453i) and the write-in registration
// (§ 9-373a), the same for a district of several towns and of one town.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026 } from './calendars.ts';
import { PROBATE_OFFICES, caseKey } from './offices.ts';

const QUOTE =
  'Nominating petitions filed with TC by: … August 5, 2026 (4:00 p.m.) … August 5, 2026 (Wednesday) Candidates & Municipal Clerk Nominating Petitions. Last day for filing nominating petitions for state, district or municipal office with the municipal clerk. … October 5, 2026, at 4:00 p.m. (Monday) Write-In Candidates Write-In Registration – All Offices – Election. Deadline for write-in candidates for any office being contested at the November 3rd election to register as write-in candidates with Secretary of the State. (§ 9-373a)';

export const fixture: RulesFixture = {
  state: 'CT',
  source: CALENDAR_2026,
  contests: [],
  cases: PROBATE_OFFICES.map((office) => ({
    id: `ct-court-2026-general-${caseKey(office)}`,
    office,
    contest: { date: '2026-11-03', kind: 'general' as const, party: null },
    expect: [
      {
        track: 'independent' as const,
        petitionDue: '2026-08-05',
        closesOn: '2026-08-05',
        closesTime: '16:00',
      },
      {
        track: 'write_in' as const,
          closesOn: '2026-10-05',
        closesTime: '16:00',
      },
    ],
    quote: QUOTE,
  })),
};
