// The 2022-11-08 state election, as the Secretary of the Commonwealth's 2022 guide publishes the
// deadlines of non-party (unenrolled) candidates (PIPE-rules-fixtures): district offices on the
// party candidates' days, May 3 and May 31; federal and statewide offices August 2 and August 30;
// every filing by 5 p.m.; withdrawals three days after (the calendar's third column is the
// non-party federal and statewide candidates'). One independent case per office on the 2022 ballot.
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

const DISTRICT =
  'Nomination papers for party and non-party candidates for district and county office must be submitted to local election officials for certification of names no later than 5 p.m. on May 3, 2022. The papers must then be picked up from the local election officials and filed with the Secretary of the Commonwealth no later than 5 p.m. on May 31, 2022. … 5 p.m. Last day and hour for filing June 3 June 10 September 2 withdrawals of or objections to nomination papers with the Secretary of the Commonwealth.';

const STATEWIDE =
  'Nomination papers for non-party candidates for federal and statewide offices must be submitted to local election officials for certification of names no later than 5 p.m. on August 2, 2022. The papers must then be picked up from the local election officials and filed with the Secretary of the Commonwealth no later than 5 p.m. on August 30, 2022. … 5 p.m. Last day and hour for filing June 3 June 10 September 2 withdrawals of or objections to nomination papers with the Secretary of the Commonwealth.';

const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'MA',
  source: {
    title: "Secretary of the Commonwealth of Massachusetts, A Candidate's Guide to the 2022 State Election",
    url: 'https://www.sec.state.ma.us/divisions/elections/download/getting-on-the-ballot/Candidates-Guide-22.pdf',
    retrievedOn: '2026-12-08',
    sha256: '58a620a7c5451563b71e06bc9fde81b0c0e5565e054ac834781813b24f54b6a1',
  },
  contests: [],
  cases: [
    ...DISTRICT_OFFICES.map((office) => ({
      id: `ma-2022-general-${caseKey(office)}`,
      office,
      contest: GENERAL,
      expect: [
        {
          track: 'independent' as const,
          petitionDue: '2022-05-03',
          closesOn: '2022-05-31',
          closesTime: '17:00',
          withdrawalDeadline: '2022-06-03',
        },
      ],
      quote: DISTRICT,
    })),
    ...[GOVERNOR, LIEUTENANT_GOVERNOR, ATTORNEY_GENERAL, SECRETARY, TREASURER, AUDITOR, US_HOUSE].map(
      (office) => ({
        id: `ma-2022-general-${caseKey(office)}`,
        office,
        contest: GENERAL,
        expect: [
          {
            track: 'independent' as const,
            petitionDue: '2022-08-02',
            closesOn: '2022-08-30',
            closesTime: '17:00',
            withdrawalDeadline: '2022-09-02',
          },
        ],
        quote: STATEWIDE,
      }),
    ),
  ],
};
