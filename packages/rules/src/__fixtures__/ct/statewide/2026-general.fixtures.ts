// The 2026-11-03 state election, as the Secretary of the State's 2026 election calendar publishes
// the deadlines of candidates who are not a party's nominee (PIPE-rules-fixtures): nominating
// petitions filed with the town clerk by 4:00 p.m. on August 5 (or with the Secretary by July 29),
// and the write-in registration with the Secretary by 4:00 p.m. on October 5. The calendar gives no
// first day of the write-in registration for 2026. One case per office on the 2026 ballot.
import type { RulesFixture } from '../../../types.ts';
import { ASSEMBLY, OFFICERS, US_HOUSE, caseKey } from './offices.ts';

const SOURCE = {
  title:
    'Office of the Secretary of the State of Connecticut, 2026 Election Calendar (rev. 05.28.26)',
  url: 'https://portal.ct.gov/-/media/sots/electionservices/calendars/2026-elections/2026-election-calendar-122325.pdf',
  retrievedOn: '2026-12-15',
  sha256: 'c3d95d2253b1e6b9e2bbdb64b461ed19871695493eda2df2226eec5f79f1ef55',
} as const;

const QUOTE =
  'Nominating petitions filed with TC by: … August 5, 2026 (4:00 p.m.) … August 5, 2026 (Wednesday) Candidates & Municipal Clerk Nominating Petitions. Last day for filing nominating petitions for state, district or municipal office with the municipal clerk. … October 5, 2026, at 4:00 p.m. (Monday) Write-In Candidates Write-In Registration – All Offices – Election. Deadline for write-in candidates for any office being contested at the November 3rd election to register as write-in candidates with Secretary of the State. (§ 9-373a)';

const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'CT',
  source: SOURCE,
  contests: [],
  cases: [...OFFICERS, US_HOUSE, ...ASSEMBLY].map((office) => ({
    id: `ct-statewide-2026-general-${caseKey(office)}`,
    office,
    contest: GENERAL,
    expect: [
      {
        track: 'independent' as const,
        petitionDue: '2026-08-05',
        closesOn: '2026-08-05',
        closesTime: '16:00',
      },
      { track: 'write_in' as const, closesOn: '2026-10-05', closesTime: '16:00' },
    ],
    quote: QUOTE,
  })),
};
