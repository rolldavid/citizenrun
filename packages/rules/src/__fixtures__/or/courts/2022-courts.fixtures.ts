// The 2022 judicial elections and the close of their filing period, as the Secretary of State's 2022
// Elections Calendar (rev. 03/22, Wayback Machine capture 20220502142448; D-955) gives their dates
// (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_URL, CIRCUIT_JUDGE_4, SUPREME_COURT_JUSTICE } from './offices.ts';

const ELECTIONS =
  'May 17, 2022 County Clerk’s office open 7 am - 8 pm. Official dropsites open until 8 pm, for minimum of 8 hours. 254.470 Election Day Primary … November 8, 2022 County Clerk’s office open 7 am - 8 pm. Official dropsites open until 8 pm, for minimum of 8 hours. 254.470 Election Day General';
const FILING =
  'March 8, 2022 Last day for major party or nonpartisan candidate to file declaration of candidacy or nominating petition. 249.037 -70 Primary … March 11, 2022 Last day for candidate, other than district candidate, to withdraw. 249.170 -67 Primary';
const PRIMARY = { date: '2022-05-17', kind: 'primary', party: null } as const;
const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;
const CLOSES = [
  { track: 'nonpartisan', closesOn: '2022-03-08', withdrawalDeadline: '2022-03-11' },
] as const;

export const fixture: RulesFixture = {
  state: 'OR',
  source: {
    title:
      'Oregon Secretary of State, Elections Division, 2022 Elections Calendar (rev. 03/22; Wayback Machine capture 20220502142448)',
    url: CALENDAR_URL,
    retrievedOn: '2026-12-09',
    sha256: 'bd7bfe86647ddd54981c411b13a861485e6f5a886f9843a25854eb8f44d75fb7',
  },
  contests: [
    {
      id: 'or-2022-supreme-court',
      office: SUPREME_COURT_JUSTICE,
      year: 2022,
      expect: [PRIMARY, GENERAL],
      quote: ELECTIONS,
    },
    {
      id: 'or-2022-circuit-judge',
      office: CIRCUIT_JUDGE_4,
      year: 2022,
      expect: [PRIMARY, GENERAL],
      quote: ELECTIONS,
    },
  ],
  cases: [
    {
      id: 'or-2022-supreme-court-filing',
      office: SUPREME_COURT_JUSTICE,
      contest: PRIMARY,
      expect: CLOSES,
      quote: FILING,
    },
    {
      id: 'or-2022-circuit-judge-filing',
      office: CIRCUIT_JUDGE_4,
      contest: PRIMARY,
      expect: CLOSES,
      quote: FILING,
    },
  ],
};
