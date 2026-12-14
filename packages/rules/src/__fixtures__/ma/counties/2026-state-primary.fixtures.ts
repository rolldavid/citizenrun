// The county offices' 2026-09-01 state primary, as the Secretary of the Commonwealth's 2026 guide
// publishes its dates and its deadlines for district and county candidates (PIPE-rules-fixtures).
// One party-primary case per partisan county office type.
import type { RulesFixture } from '../../../types.ts';
import { NORFOLK_COMMISSIONER, NORFOLK_OFFICES } from './offices.ts';

const DEADLINES =
  'District & County Candidates For candidates running for State Senate, State Representative, Governor’s Council, District Attorney, Register of Probate, County Commissioner, County Treasurer, or Sheriff. … 5:00 p.m., last day and hour to submit nomination papers to local election officials for certification of signatures. April 28, 2026 … 5:00 p.m., last day and hour to file nomination papers (including party enrollment or voter registration certificate and Ethics receipt) with the Secretary of the Commonwealth. May 26, 2026 5:00 p.m., last day and hour to file withdrawals of or objections to nomination papers with the Secretary of the Commonwealth. May 29, 2026';

export const fixture: RulesFixture = {
  state: 'MA',
  source: {
    title: "Secretary of the Commonwealth of Massachusetts, A Candidate's Guide to Running for Office in 2026",
    url: 'https://www.sec.state.ma.us/divisions/elections/download/getting-on-the-ballot/Candidates-Guide-2026.pdf',
    retrievedOn: '2026-12-07',
    sha256: '9e4dfea9047591a83e9360196c7874f9999e9940c742c20e7c0e22787ce878f5',
  },
  contests: [
    {
      id: 'ma-2026-county-commissioner-contests',
      office: NORFOLK_COMMISSIONER,
      year: 2026,
      expect: [
        { date: '2026-09-01', kind: 'primary', party: 'democratic' },
        { date: '2026-09-01', kind: 'primary', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote:
        'The State Primaries will be held on Tuesday, September 1, 2026. The State Election will be held on Tuesday, November 3, 2026.',
    },
  ],
  cases: NORFOLK_OFFICES.map((office) => ({
    id: `ma-2026-primary-${office.officeTypeId}`,
    office,
    contest: { date: '2026-09-01', kind: 'primary', party: 'republican' } as const,
    expect: [
      {
        track: 'party_primary',
        closesOn: '2026-05-26',
        closesTime: '17:00',
        petitionDue: '2026-04-28',
        withdrawalDeadline: '2026-05-29',
      },
    ],
    quote: DEADLINES,
  })),
};
