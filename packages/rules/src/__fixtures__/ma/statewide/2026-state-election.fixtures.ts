// The 2026-11-03 state election, as the Secretary of the Commonwealth's 2026 guide publishes the
// deadlines of non-party candidates (PIPE-rules-fixtures): district candidates on the district
// table's days, April 28, May 26 and May 29 (the table is for every district and county candidate,
// its first row naming the day "for a person running only in the state election to unenroll from a
// party"); federal and statewide non-party candidates July 28, August 25 and August 28; every
// filing by 5:00 p.m. One independent case per office on the 2026 ballot.
import type { RulesFixture } from '../../../types.ts';
import { DISTRICT_OFFICES, FEDERAL_AND_STATEWIDE_OFFICES, caseKey } from './offices.ts';

const DISTRICT =
  'District & County Candidates For candidates running for State Senate, State Representative, Governor’s Council, District Attorney, Register of Probate, County Commissioner, County Treasurer, or Sheriff. Event Date Last day for a person running in the state primary to enroll in a party or for a person running only in the state election to unenroll from a party (except newly registered voters). February 24, 2026 5:00 p.m., last day and hour to submit nomination papers to local election officials for certification of signatures. April 28, 2026 … 5:00 p.m., last day and hour to file nomination papers (including party enrollment or voter registration certificate and Ethics receipt) with the Secretary of the Commonwealth. May 26, 2026 5:00 p.m., last day and hour to file withdrawals of or objections to nomination papers with the Secretary of the Commonwealth. May 29, 2026';

const STATEWIDE =
  'Federal & Statewide Non-Party Candidates For non-party candidates running for U.S. Senate, U.S. Representative, Governor, Lieutenant Governor, Attorney General, Secretary of State, Treasurer, or Auditor. … 5:00 p.m., last day and hour to submit nomination papers to local election officials for certification of signatures. July 28, 2026 … 5:00 p.m., last day and hour to file nomination papers (including voter registration certificate, OCPF Receipt, and Ethics receipt) with the Secretary of the Commonwealth. August 25, 2026 5:00 p.m., last day and hour to file withdrawals of or objections to nomination papers with the Secretary of the Commonwealth. August 28, 2026';

const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'MA',
  source: {
    title: "Secretary of the Commonwealth of Massachusetts, A Candidate's Guide to Running for Office in 2026",
    url: 'https://www.sec.state.ma.us/divisions/elections/download/getting-on-the-ballot/Candidates-Guide-2026.pdf',
    retrievedOn: '2026-12-08',
    sha256: '9e4dfea9047591a83e9360196c7874f9999e9940c742c20e7c0e22787ce878f5',
  },
  contests: [],
  cases: [
    ...DISTRICT_OFFICES.map((office) => ({
      id: `ma-2026-general-${caseKey(office)}`,
      office,
      contest: GENERAL,
      expect: [
        {
          track: 'independent' as const,
          petitionDue: '2026-04-28',
          closesOn: '2026-05-26',
          closesTime: '17:00',
          withdrawalDeadline: '2026-05-29',
        },
      ],
      quote: DISTRICT,
    })),
    ...FEDERAL_AND_STATEWIDE_OFFICES.map((office) => ({
      id: `ma-2026-general-${caseKey(office)}`,
      office,
      contest: GENERAL,
      expect: [
        {
          track: 'independent' as const,
          petitionDue: '2026-07-28',
          closesOn: '2026-08-25',
          closesTime: '17:00',
          withdrawalDeadline: '2026-08-28',
        },
      ],
      quote: STATEWIDE,
    })),
  ],
};
