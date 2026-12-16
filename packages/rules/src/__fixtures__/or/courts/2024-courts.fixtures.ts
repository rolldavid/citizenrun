// The 2024 judicial elections and the close of their filing period, as the Secretary of State's 2024
// Elections Calendar (rev. 02/24, Wayback Machine capture 20240528171523; D-955) gives their dates
// (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_URL, CIRCUIT_JUDGE_4, SUPREME_COURT_JUSTICE } from './offices.ts';

const ELECTIONS =
  'May 21, 2024 Election Day. County Clerk’s office open 7 am - 8 pm. Official dropsites open until 8 pm, for minimum of 8 hours. 254.470 Election Day Primary … November 5, 2024 Election Day. County Clerk’s office open 7 am - 8 pm. Official dropsites open until 8 pm, for minimum of 8 hours. 254.470 Election Day General';
const FILING =
  'March 12, 2024 Last day for major party or nonpartisan candidate to file declaration of candidacy or nominating petition. 249.037 -70 Primary … March 15, 2024 Last day for candidate, other than district candidate, to withdraw. 249.170 -67 Primary';
const PRIMARY = { date: '2024-05-21', kind: 'primary', party: null } as const;
const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;
const CLOSES = [
  { track: 'nonpartisan', closesOn: '2024-03-12', withdrawalDeadline: '2024-03-15' },
] as const;

export const fixture: RulesFixture = {
  state: 'OR',
  source: {
    title:
      'Oregon Secretary of State, Elections Division, 2024 Elections Calendar (rev. 02/24; Wayback Machine capture 20240528171523)',
    url: CALENDAR_URL,
    retrievedOn: '2026-12-09',
    sha256: '2bc35f8ab14f4433987a0317dcf5db3346915dd901e2aaf581b44041d5cd3c6c',
  },
  contests: [
    {
      id: 'or-2024-supreme-court',
      office: SUPREME_COURT_JUSTICE,
      year: 2024,
      expect: [PRIMARY, GENERAL],
      quote: ELECTIONS,
    },
    {
      id: 'or-2024-circuit-judge',
      office: CIRCUIT_JUDGE_4,
      year: 2024,
      expect: [PRIMARY, GENERAL],
      quote: ELECTIONS,
    },
  ],
  cases: [
    {
      id: 'or-2024-supreme-court-filing',
      office: SUPREME_COURT_JUSTICE,
      contest: PRIMARY,
      expect: CLOSES,
      quote: FILING,
    },
    {
      id: 'or-2024-circuit-judge-filing',
      office: CIRCUIT_JUDGE_4,
      contest: PRIMARY,
      expect: CLOSES,
      quote: FILING,
    },
  ],
};
