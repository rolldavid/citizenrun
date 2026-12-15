// The first day of the 2026 judicial filing period, as the Secretary of State's 2025 Elections
// Calendar (rev. 05/2025, Wayback Machine capture 20250523173746; D-955) gives it
// (PIPE-rules-fixtures). The day opens the period for every candidate, the incumbents included.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_URL, CIRCUIT_JUDGE_4, SUPREME_COURT_JUSTICE } from './offices.ts';

const OPENS =
  'September 11, 2025 First day for major party or nonpartisan candidate to file declaration of candidacy or nominating petition. Includes precinct committeeperson. 249.037 -250 Primary';
const PRIMARY = { date: '2026-05-19', kind: 'primary', party: null } as const;
const OPENS_ON = [
  { track: 'incumbent', opensOn: '2025-09-11' },
  { track: 'nonpartisan', opensOn: '2025-09-11' },
] as const;

export const fixture: RulesFixture = {
  state: 'OR',
  source: {
    title:
      'Oregon Secretary of State, Elections Division, 2025 Elections Calendar (rev. 05/2025; Wayback Machine capture 20250523173746)',
    url: CALENDAR_URL,
    retrievedOn: '2026-12-09',
    sha256: '20eeac25e92927a6d33aa026f0aaff2fdbe6ad180c7d09925aab2b1dbb422430',
  },
  contests: [],
  cases: [
    {
      id: 'or-2026-supreme-court-filing-opens',
      office: SUPREME_COURT_JUSTICE,
      contest: PRIMARY,
      expect: OPENS_ON,
      quote: OPENS,
    },
    {
      id: 'or-2026-circuit-judge-filing-opens',
      office: CIRCUIT_JUDGE_4,
      contest: PRIMARY,
      expect: OPENS_ON,
      quote: OPENS,
    },
  ],
};
