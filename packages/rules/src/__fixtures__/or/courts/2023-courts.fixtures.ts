// The first day of the 2024 judicial filing period, as the Secretary of State's 2023 Elections
// Calendar (rev. 12/22, Wayback Machine capture 20230321054856; D-955) gives it (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_URL, CIRCUIT_JUDGE_4, SUPREME_COURT_JUSTICE } from './offices.ts';

const OPENS =
  'September 14, 2023 First day for major party or nonpartisan candidate to file declaration of candidacy or nominating petition. Includes precinct committeeperson. 249.037 -250 Primary';
const PRIMARY = { date: '2024-05-21', kind: 'primary', party: null } as const;

export const fixture: RulesFixture = {
  state: 'OR',
  source: {
    title:
      'Oregon Secretary of State, Elections Division, 2023 Elections Calendar (rev. 12/22; Wayback Machine capture 20230321054856)',
    url: CALENDAR_URL,
    retrievedOn: '2026-12-09',
    sha256: 'aa9997ef3b49017fa195f34e04b289c299643844ea7c2812e02d31096b7af4e2',
  },
  contests: [],
  cases: [
    {
      id: 'or-2024-supreme-court-filing-opens',
      office: SUPREME_COURT_JUSTICE,
      contest: PRIMARY,
      expect: [{ track: 'nonpartisan', opensOn: '2023-09-14' }],
      quote: OPENS,
    },
    {
      id: 'or-2024-circuit-judge-filing-opens',
      office: CIRCUIT_JUDGE_4,
      contest: PRIMARY,
      expect: [{ track: 'nonpartisan', opensOn: '2023-09-14' }],
      quote: OPENS,
    },
  ],
};
