// The county offices' 2024-06-11 primary, as the Secretary of State's 2024 Candidate's Guide to
// Ballot Access publishes its petition and write-in deadlines (PIPE-rules-fixtures). June 1, 2024 was a Saturday, so the non-party petitions were due Monday 3 June (21-A M.R.S. §6).
// One party-primary case per partisan county office type (R-016).
import type { RulesFixture } from '../../../types.ts';
import { GUIDE_2024 } from './calendars.ts';
import { CUMBERLAND_OFFICES } from './offices.ts';

const QUOTE =
  'You may begin circulating petitions January 1, 2024, and they must be submitted by the applicable deadline … Petitions must be filed with the Secretary of State on or before 5 p.m. on March 15, 2024. … Who has filed a "Declaration of Write-In Candidacy" no later than 70 days prior to the election in question: o By 5 p.m. on Tuesday, April 2, 2024 for the June 11 , 2024 Primary Election; and o By 5 p.m. on Tuesday, August 27, 2024 for the November 5, 2024 General Election.';

export const fixture: RulesFixture = {
  state: 'ME',
  source: GUIDE_2024,
  contests: [],
  cases: CUMBERLAND_OFFICES.map((office) => ({
    id: `me-2024-primary-${office.officeTypeId}`,
    office,
    contest: { date: '2024-06-11', kind: 'primary', party: 'republican' } as const,
    expect: [
      {
        track: 'party_primary',
        closesOn: '2024-03-15',
        closesTime: '17:00',
        petitionOpens: '2024-01-01',
        petitionDue: '2024-03-15',
      },
      { track: 'write_in', closesOn: '2024-04-02' },
    ],
    quote: QUOTE,
  })),
};
