// The 2026 contests from Greenlee County's list of the offices up in 2026: the primary and general
// election days for every state office it lists, the Lieutenant Governor at the general only (named
// by the governor nominee, Ariz. Const. art. 5, sec. 1(C)). The parties are the five ballots of the
// 2026 primary.
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { GREENLEE_2026_OFFICES } from './calendars.ts';
import { EXECUTIVE_YEAR_FILERS, LIEUTENANT_GOVERNOR } from './offices.ts';

const DAYS = 'Primary Election – July 21, 2026 General Election –November 3, 2026';

const PRIMARY = { date: '2026-07-21', kind: 'primary' } as const;
const GENERAL: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
const PARTISAN: readonly ContestRef[] = [
  { ...PRIMARY, party: 'democratic' },
  { ...PRIMARY, party: 'green' },
  { ...PRIMARY, party: 'libertarian' },
  { ...PRIMARY, party: 'no_labels' },
  { ...PRIMARY, party: 'republican' },
  GENERAL,
];

export const fixture: RulesFixture = {
  state: 'AZ',
  source: GREENLEE_2026_OFFICES,
  contests: [
    ...EXECUTIVE_YEAR_FILERS.map(([name, office]) => ({
      id: `az-2026-${name}-contests`,
      office,
      year: 2026,
      expect: PARTISAN,
      quote: DAYS,
    })),
    {
      id: 'az-2026-lieutenant-governor-contests',
      office: LIEUTENANT_GOVERNOR,
      year: 2026,
      expect: [GENERAL],
      quote: DAYS,
    },
  ],
  cases: [],
};
