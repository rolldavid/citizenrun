// The 2026-09-01 state primary, as the Secretary of the Commonwealth's 2026 guide publishes its
// dates, its two parties and the deadlines of party candidates (PIPE-rules-fixtures): district
// candidates submit their papers to the local election officials by April 28, file them with the
// Secretary by May 26 and may withdraw until May 29; federal and statewide party candidates May 5,
// June 2 and June 5, each at 5:00 p.m. One party-primary case per office on the 2026 ballot.
import type { RulesFixture } from '../../../types.ts';
import { DISTRICT_OFFICES, FEDERAL_AND_STATEWIDE_OFFICES, GOVERNOR, caseKey } from './offices.ts';

const DATES =
  'The State Primaries will be held on Tuesday, September 1, 2026. The State Election will be held on Tuesday, November 3, 2026. … If you are registered in a political party (Democratic or Republican), you must be nominated at the state primary;';

const DISTRICT =
  'District & County Candidates For candidates running for State Senate, State Representative, Governor’s Council, District Attorney, Register of Probate, County Commissioner, County Treasurer, or Sheriff. … 5:00 p.m., last day and hour to submit nomination papers to local election officials for certification of signatures. April 28, 2026 … 5:00 p.m., last day and hour to file nomination papers (including party enrollment or voter registration certificate and Ethics receipt) with the Secretary of the Commonwealth. May 26, 2026 5:00 p.m., last day and hour to file withdrawals of or objections to nomination papers with the Secretary of the Commonwealth. May 29, 2026';

const STATEWIDE =
  'Federal & Statewide Party Candidates For party candidates running for U.S. Senate, U.S. Representative, Governor, Lieutenant Governor, Attorney General, Secretary of State, Treasurer, or Auditor. … 5:00 p.m., last day and hour to submit nomination papers to local election officials for certification of signatures. May 5, 2026 … 5:00 p.m., last day and hour to file nomination papers (including party enrollment certificate, OCPF receipt and Ethics receipt) with the Secretary of the Commonwealth. June 2, 2026 5:00 p.m., last day and hour to file withdrawals of or objections to nomination papers with the Secretary of the Commonwealth. June 5, 2026';

const PRIMARY = { date: '2026-09-01', kind: 'primary', party: 'republican' } as const;

export const fixture: RulesFixture = {
  state: 'MA',
  source: {
    title: "Secretary of the Commonwealth of Massachusetts, A Candidate's Guide to Running for Office in 2026",
    url: 'https://www.sec.state.ma.us/divisions/elections/download/getting-on-the-ballot/Candidates-Guide-2026.pdf',
    retrievedOn: '2026-12-08',
    sha256: '9e4dfea9047591a83e9360196c7874f9999e9940c742c20e7c0e22787ce878f5',
  },
  contests: [
    {
      id: 'ma-2026-governor-contests',
      office: GOVERNOR,
      year: 2026,
      expect: [
        { date: '2026-09-01', kind: 'primary', party: 'democratic' },
        { date: '2026-09-01', kind: 'primary', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: DATES,
    },
  ],
  cases: [
    ...DISTRICT_OFFICES.map((office) => ({
      id: `ma-2026-primary-${caseKey(office)}`,
      office,
      contest: PRIMARY,
      expect: [
        {
          track: 'party_primary' as const,
          petitionDue: '2026-04-28',
          closesOn: '2026-05-26',
          closesTime: '17:00',
          withdrawalDeadline: '2026-05-29',
        },
      ],
      quote: DISTRICT,
    })),
    ...FEDERAL_AND_STATEWIDE_OFFICES.map((office) => ({
      id: `ma-2026-primary-${caseKey(office)}`,
      office,
      contest: PRIMARY,
      expect: [
        {
          track: 'party_primary' as const,
          petitionDue: '2026-05-05',
          closesOn: '2026-06-02',
          closesTime: '17:00',
          withdrawalDeadline: '2026-06-05',
        },
      ],
      quote: STATEWIDE,
    })),
  ],
};
