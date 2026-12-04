// The county offices' 2022-06-14 primary, as the Secretary of State's 2022 Candidate's Guide to
// Ballot Access publishes its petition and write-in deadlines (PIPE-rules-fixtures). March 15, June 1 and the 60th day before each election fell on weekdays.
// One party-primary case per partisan county office type (R-016).
import type { RulesFixture } from '../../../types.ts';
import { GUIDE_2022 } from './calendars.ts';
import { CUMBERLAND_OFFICES } from './offices.ts';

const QUOTE =
  'You may begin circulating petitions January 1, 2022, and they must be submitted by the applicable deadline for either primary (party) or non-party petitions. … Petitions must be filed with the Secretary of State on or before 5 p.m. on March 15, 2022. … Who has filed a “Declaration of Write-in Candidacy” no later than 60 days prior to the election, which is April 15, 2022 for the Primary Election and September 9, 2022 for the General Election.';

export const fixture: RulesFixture = {
  state: 'ME',
  source: GUIDE_2022,
  contests: [],
  cases: CUMBERLAND_OFFICES.map((office) => ({
    id: `me-2022-primary-${office.officeTypeId}`,
    office,
    contest: { date: '2022-06-14', kind: 'primary', party: 'republican' } as const,
    expect: [
      {
        track: 'party_primary',
        closesOn: '2022-03-15',
        closesTime: '17:00',
        petitionOpens: '2022-01-01',
        petitionDue: '2022-03-15',
      },
      { track: 'write_in', closesOn: '2022-04-15' },
    ],
    quote: QUOTE,
  })),
};
