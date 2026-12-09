// The county offices' June 4, 2024 primary, as Des Moines County's notice of March 4, 2024 publishes
// the county candidates' filing period and withdrawal deadline (PIPE-rules-fixtures). No date of
// the year moved.
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { DES_MOINES_2024 } from './calendars.ts';
import { AUDITOR, SHERIFF, SUPERVISORS } from './offices.ts';
import type { FixtureOffice } from './offices.ts';

const PRIMARY: ContestRef = { date: '2024-06-04', kind: 'primary', party: 'democratic' };

const FILING =
  'The Des Moines County Auditor\'s Office is now accepting Nomination papers for the County seats that will be listed on the June 4, 2024 Primary Election. The seats up for re-election are (2) County Supervisors, County Auditor, and the County Sheriff. Filing period - March 4, 2024 - March 22, 2024 at 5:00 PM. … Withdrawal Deadline - March 27, 2024';

function partyCase(id: string, office: FixtureOffice): RulesFixture['cases'][number] {
  return {
    id,
    office,
    contest: PRIMARY,
    expect: [
      {
        track: 'party_primary',
        opensOn: '2024-03-04',
        closesOn: '2024-03-22',
        closesTime: '17:00',
        petitionDue: '2024-03-22',
        withdrawalDeadline: '2024-03-27',
      },
    ],
    quote: FILING,
  };
}

export const fixture: RulesFixture = {
  state: 'IA',
  source: DES_MOINES_2024,
  contests: [],
  cases: [
    partyCase('ia-2024-primary-county-auditor', AUDITOR),
    partyCase('ia-2024-primary-sheriff', SHERIFF),
    partyCase('ia-2024-primary-supervisors', SUPERVISORS),
  ],
};
