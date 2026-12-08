// The county offices' 2024-11-05 state election, as the Secretary of the Commonwealth's "How to Run
// for Office in 2024" page publishes the deadlines of district and county candidates, party and
// non-party alike (PIPE-rules-fixtures). One independent case per partisan county office type the
// page puts on the 2024 ballot.
import type { RulesFixture } from '../../../types.ts';
import { PAGE_2024 } from './calendars.ts';
import { NORFOLK_COMMISSIONER, NORFOLK_REGISTER } from './offices.ts';

const DEADLINES =
  'If you’re running as an unenrolled candidate – often referred to as an “Independent” – or you’re a member of a political designation, you can run as a non-party candidate in the November State Election. … Deadlines are at 5 p.m. unless otherwise noted. … District & County Candidates … Deadline to submit nomination papers to local election offices | Tuesday, April 30, 2024 … Deadline to submit nomination papers to Elections Division | Tuesday, May 28, 2024';

export const fixture: RulesFixture = {
  state: 'MA',
  source: PAGE_2024,
  contests: [],
  cases: [NORFOLK_COMMISSIONER, NORFOLK_REGISTER].map((office) => ({
    id: `ma-2024-general-${office.officeTypeId}`,
    office,
    contest: { date: '2024-11-05', kind: 'general', party: null } as const,
    expect: [
      {
        track: 'independent',
        closesOn: '2024-05-28',
        closesTime: '17:00',
        petitionDue: '2024-04-30',
      },
    ],
    quote: DEADLINES,
  })),
};
