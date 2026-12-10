// The county offices' 2022-09-06 state primary, as the Secretary of the Commonwealth's 2022 guide
// publishes its dates and its deadlines for district and county offices (PIPE-rules-fixtures). One
// party-primary case per partisan county office type.
import type { RulesFixture } from '../../../types.ts';
import { NORFOLK_COMMISSIONER, NORFOLK_OFFICES } from './offices.ts';

const DEADLINES =
  'Nomination papers for party and non-party candidates for district and county office must be submitted to local election officials for certification of names no later than 5 p.m. on May 3, 2022. The papers must then be picked up from the local election officials and filed with the Secretary of the Commonwealth no later than 5 p.m. on May 31, 2022. … 5 p.m. Last day and hour for filing June 3 June 10 September 2 withdrawals of or objections to nomination papers with the Secretary of the Commonwealth.';

export const fixture: RulesFixture = {
  state: 'MA',
  source: {
    title: "Secretary of the Commonwealth of Massachusetts, A Candidate's Guide to the 2022 State Election",
    url: 'https://www.sec.state.ma.us/divisions/elections/download/getting-on-the-ballot/Candidates-Guide-22.pdf',
    retrievedOn: '2026-12-07',
    sha256: '58a620a7c5451563b71e06bc9fde81b0c0e5565e054ac834781813b24f54b6a1',
  },
  contests: [
    {
      id: 'ma-2022-county-commissioner-contests',
      office: NORFOLK_COMMISSIONER,
      year: 2022,
      expect: [
        { date: '2022-09-06', kind: 'primary', party: 'democratic' },
        { date: '2022-09-06', kind: 'primary', party: 'republican' },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote:
        'The state primaries will be held on Tuesday, September 6, 2022 . The state election will be held on Tuesday, November 8, 2022 .',
    },
  ],
  cases: NORFOLK_OFFICES.map((office) => ({
    id: `ma-2022-primary-${office.officeTypeId}`,
    office,
    contest: { date: '2022-09-06', kind: 'primary', party: 'democratic' } as const,
    expect: [
      {
        track: 'party_primary',
        closesOn: '2022-05-31',
        closesTime: '17:00',
        petitionDue: '2022-05-03',
        withdrawalDeadline: '2022-06-03',
      },
    ],
    quote: DEADLINES,
  })),
};
