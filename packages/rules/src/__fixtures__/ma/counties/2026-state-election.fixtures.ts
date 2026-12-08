// The county offices' 2026-11-03 state election, as the Secretary of the Commonwealth's 2026 guide
// publishes the deadlines of district and county candidates, party and non-party alike
// (PIPE-rules-fixtures). One independent case per partisan county office type.
import type { RulesFixture } from '../../../types.ts';
import { GUIDE_2026 } from './calendars.ts';
import { NORFOLK_OFFICES } from './offices.ts';

const DEADLINES =
  'Last day for a person running in the state primary to enroll in a party or for a person running only in the state election to unenroll from a party (except newly registered voters). February 24, 2026 5:00 p.m., last day and hour to submit nomination papers to local election officials for certification of signatures. April 28, 2026 … 5:00 p.m., last day and hour to file nomination papers (including party enrollment or voter registration certificate and Ethics receipt) with the Secretary of the Commonwealth. May 26, 2026 5:00 p.m., last day and hour to file withdrawals of or objections to nomination papers with the Secretary of the Commonwealth. May 29, 2026';

export const fixture: RulesFixture = {
  state: 'MA',
  source: GUIDE_2026,
  contests: [],
  cases: NORFOLK_OFFICES.map((office) => ({
    id: `ma-2026-general-${office.officeTypeId}`,
    office,
    contest: { date: '2026-11-03', kind: 'general', party: null } as const,
    expect: [
      {
        track: 'independent',
        closesOn: '2026-05-26',
        closesTime: '17:00',
        petitionDue: '2026-04-28',
        withdrawalDeadline: '2026-05-29',
      },
    ],
    quote: DEADLINES,
  })),
};
