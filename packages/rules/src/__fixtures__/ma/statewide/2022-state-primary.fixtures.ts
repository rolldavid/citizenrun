// The 2022-09-06 state primary, as the Secretary of the Commonwealth's 2022 guide publishes its
// dates and the deadlines of party candidates (PIPE-rules-fixtures): district offices submit their
// papers to the local election officials by May 3 and file them with the Secretary by May 31;
// federal and statewide offices by May 10 and June 7; withdrawals three days after each. One
// party-primary case per office on the 2022 ballot (no United States Senator was elected in 2022).
// The calendar's withdrawal row lists its three columns' days in order: party and non-party district
// and county candidates, party federal and statewide candidates, non-party federal and statewide
// candidates. Every deadline is at 5 p.m.
import type { RulesFixture } from '../../../types.ts';
import {
  ATTORNEY_GENERAL,
  AUDITOR,
  DISTRICT_OFFICES,
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  SECRETARY,
  TREASURER,
  US_HOUSE,
  caseKey,
} from './offices.ts';
import type { FixtureOffice } from './offices.ts';

const DATES =
  'The state primaries will be held on Tuesday, September 6, 2022 . The state election will be held on Tuesday, November 8, 2022 . … Currently there are two recognized political parties in Massachusetts: Democratic and Republican.';

const DISTRICT =
  'Nomination papers for party and non-party candidates for district and county office must be submitted to local election officials for certification of names no later than 5 p.m. on May 3, 2022. The papers must then be picked up from the local election officials and filed with the Secretary of the Commonwealth no later than 5 p.m. on May 31, 2022. … 5 p.m. Last day and hour for filing June 3 June 10 September 2 withdrawals of or objections to nomination papers with the Secretary of the Commonwealth.';

const STATEWIDE =
  'Nomination papers for party candidates for federal and statewide offices must be submitted to local election officials for certification of names no later than 5 p.m. on May 10, 2022. The papers must then be picked up from the local election officials and filed with the Secretary of the Commonwealth no later than 5 p.m. on June 7, 2022. … 5 p.m. Last day and hour for filing June 3 June 10 September 2 withdrawals of or objections to nomination papers with the Secretary of the Commonwealth.';

const PRIMARY = { date: '2022-09-06', kind: 'primary', party: 'democratic' } as const;

const FEDERAL_AND_STATEWIDE_2022: readonly FixtureOffice[] = [
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  ATTORNEY_GENERAL,
  SECRETARY,
  TREASURER,
  AUDITOR,
  US_HOUSE,
];

export const fixture: RulesFixture = {
  state: 'MA',
  source: {
    title: "Secretary of the Commonwealth of Massachusetts, A Candidate's Guide to the 2022 State Election",
    url: 'https://www.sec.state.ma.us/divisions/elections/download/getting-on-the-ballot/Candidates-Guide-22.pdf',
    retrievedOn: '2026-12-08',
    sha256: '58a620a7c5451563b71e06bc9fde81b0c0e5565e054ac834781813b24f54b6a1',
  },
  contests: [
    {
      id: 'ma-2022-governor-contests',
      office: GOVERNOR,
      year: 2022,
      expect: [
        { date: '2022-09-06', kind: 'primary', party: 'democratic' },
        { date: '2022-09-06', kind: 'primary', party: 'republican' },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote: DATES,
    },
  ],
  cases: [
    ...DISTRICT_OFFICES.map((office) => ({
      id: `ma-2022-primary-${caseKey(office)}`,
      office,
      contest: PRIMARY,
      expect: [
        {
          track: 'party_primary' as const,
          petitionDue: '2022-05-03',
          closesOn: '2022-05-31',
          closesTime: '17:00',
          withdrawalDeadline: '2022-06-03',
        },
      ],
      quote: DISTRICT,
    })),
    ...FEDERAL_AND_STATEWIDE_2022.map((office) => ({
      id: `ma-2022-primary-${caseKey(office)}`,
      office,
      contest: PRIMARY,
      expect: [
        {
          track: 'party_primary' as const,
          petitionDue: '2022-05-10',
          closesOn: '2022-06-07',
          closesTime: '17:00',
          withdrawalDeadline: '2022-06-10',
        },
      ],
      quote: STATEWIDE,
    })),
  ],
};
