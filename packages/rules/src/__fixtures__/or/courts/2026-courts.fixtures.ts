// The 2026 judicial elections and the close of their filing period, the incumbents' seven days
// earlier, as the Secretary of State's 2026 Elections Calendar gives their dates (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_URL, CIRCUIT_JUDGE_4, SUPREME_COURT_JUSTICE } from './offices.ts';

const ELECTIONS =
  'May 19, 2026 Election Day. County Clerk’s office open 7 am - 8 pm. Official dropsites open until 8 pm, for minimum of 8 hours. 254.470 Election Day Primary … November 3, 2026 Election Day. County Clerk’s office open 7 am - 8 pm. Official dropsites open until 8 pm, for minimum of 8 hours. 254.470 Election Day General';
const FILING =
  'March 3, 2026 Last day for major party or nonpartisan elected incumbent candidate seeking re-election to the same office, to file declaration of candidacy or nominating petition. 249.037 -7 Primary Filing Deadline … March 10, 2026 Last day for major party or nonpartisan candidate, other than elected incumbent seeking re-election to the same office, to file declaration of candidacy or nominating petition. 249.037 -70 Primary … March 13, 2026 Last day for candidate, other than district candidate, to withdraw. 249.170 -67 Primary';
const PRIMARY = { date: '2026-05-19', kind: 'primary', party: null } as const;
const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;
const CLOSES = [
  { track: 'incumbent', closesOn: '2026-03-03', withdrawalDeadline: '2026-03-13' },
  { track: 'nonpartisan', closesOn: '2026-03-10', withdrawalDeadline: '2026-03-13' },
] as const;

export const fixture: RulesFixture = {
  state: 'OR',
  source: {
    title: 'Oregon Secretary of State, Elections Division, 2026 Elections Calendar',
    url: CALENDAR_URL,
    retrievedOn: '2026-12-09',
    sha256: '1584c5871351142450cd5c9217e395e49f8e887217522539412b5301c0f29c75',
  },
  contests: [
    {
      id: 'or-2026-supreme-court',
      office: SUPREME_COURT_JUSTICE,
      year: 2026,
      expect: [PRIMARY, GENERAL],
      quote: ELECTIONS,
    },
    {
      id: 'or-2026-circuit-judge',
      office: CIRCUIT_JUDGE_4,
      year: 2026,
      expect: [PRIMARY, GENERAL],
      quote: ELECTIONS,
    },
  ],
  cases: [
    {
      id: 'or-2026-supreme-court-filing',
      office: SUPREME_COURT_JUSTICE,
      contest: PRIMARY,
      expect: CLOSES,
      quote: FILING,
    },
    {
      id: 'or-2026-circuit-judge-filing',
      office: CIRCUIT_JUDGE_4,
      contest: PRIMARY,
      expect: CLOSES,
      quote: FILING,
    },
  ],
};
