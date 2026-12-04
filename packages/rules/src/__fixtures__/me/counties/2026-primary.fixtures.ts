// The county offices' 2026-06-09 primary, as the Secretary of State's 2026 Candidate's Guide to
// Ballot Access publishes its petition and write-in deadlines (PIPE-rules-fixtures). March 15, 2026 was a Sunday, so the primary petitions were due Monday 16 March (21-A M.R.S. §6).
// One party-primary case per partisan county office type (R-016).
import type { RulesFixture } from '../../../types.ts';
import { GUIDE_2026 } from './calendars.ts';
import { CUMBERLAND_OFFICES } from './offices.ts';

const QUOTE =
  'You may begin circulating petitions on January 1, 2026, and they must be submitted by the applicable deadline. … Petitions must be filed with the Secretary of State on or before 5 p.m. on March 16, 2026. … Who has filed a “Declaration of Write-In Candidacy” no later than 70 days prior to the election in question: o By 5 p.m. on Tuesday, March 31, 2026 for the June 9, 2026 Primary Election; or o By 5 p.m. on Tuesday, August 25, 2026 for the November 3, 2026 General Election.';

export const fixture: RulesFixture = {
  state: 'ME',
  source: GUIDE_2026,
  contests: [],
  cases: CUMBERLAND_OFFICES.map((office) => ({
    id: `me-2026-primary-${office.officeTypeId}`,
    office,
    contest: { date: '2026-06-09', kind: 'primary', party: 'republican' } as const,
    expect: [
      {
        track: 'party_primary',
        closesOn: '2026-03-16',
        closesTime: '17:00',
        petitionOpens: '2026-01-01',
        petitionDue: '2026-03-16',
      },
      { track: 'write_in', closesOn: '2026-03-31', closesTime: '17:00' },
    ],
    quote: QUOTE,
  })),
};
