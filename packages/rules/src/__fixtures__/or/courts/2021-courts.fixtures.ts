// The first day of the 2022 judicial filing period, as the Secretary of State's 2021 Elections
// Calendar (rev. 10/20, Wayback Machine capture 20210914181215; D-955) gives it (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_URL, CIRCUIT_JUDGE_4, SUPREME_COURT_JUSTICE } from './offices.ts';

const OPENS =
  '9/9/2021 First day for major party or nonpartisan candidate to file declaration of candidacy or nominating petition. Includes precinct committeeperson. (Primary Election) 249.037';
const PRIMARY = { date: '2022-05-17', kind: 'primary', party: null } as const;

export const fixture: RulesFixture = {
  state: 'OR',
  source: {
    title:
      'Oregon Secretary of State, Elections Division, 2021 Elections Calendar (rev. 10/20; Wayback Machine capture 20210914181215)',
    url: CALENDAR_URL,
    retrievedOn: '2026-12-09',
    sha256: 'ed052eafd51cf4999007e93729b59d28b4100736f2d827d29c8191e8bd979b30',
  },
  contests: [],
  cases: [
    {
      id: 'or-2022-supreme-court-filing-opens',
      office: SUPREME_COURT_JUSTICE,
      contest: PRIMARY,
      expect: [{ track: 'nonpartisan', opensOn: '2021-09-09' }],
      quote: OPENS,
    },
    {
      id: 'or-2022-circuit-judge-filing-opens',
      office: CIRCUIT_JUDGE_4,
      contest: PRIMARY,
      expect: [{ track: 'nonpartisan', opensOn: '2021-09-09' }],
      quote: OPENS,
    },
  ],
};
