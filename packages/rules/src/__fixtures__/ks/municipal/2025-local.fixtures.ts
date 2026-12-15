// The 2025 municipal primary (2025-08-05) and general election (2025-11-04) on the Finney County
// Clerk's 2025 election page: June 1, 2025 was a Sunday, so the declaration was due by noon on
// Monday, June 2 (K.S.A. 25-21a03(b)).
import type { RulesFixture } from '../../../types.ts';
import { cityCases, cityContests } from './offices.ts';

const DATES = 'AUGUST 5 * • NOVEMBER 4';
const FILING = 'CANDIDATE FILING DEADLINE: JUNE 2, 2025 at NOON';

const PRIMARY = { date: '2025-08-05', kind: 'primary', party: null } as const;

export const fixture: RulesFixture = {
  state: 'KS',
  source: {
    title: 'Finney County, Kansas: 2025 Election',
    url: 'https://finneycounty.org/854/2025-Election',
    retrievedOn: '2026-12-14',
    sha256: '03efd997e1da14c1a626f8289c530b8a1d2d005fe840a39582e9b6e6f142a02f',
  },
  contests: cityContests(2025, '2025-08-05', '2025-11-04', DATES),
  cases: [
    ...cityCases(
      'ks-2025-city-declaration',
      PRIMARY,
      [{ track: 'nonpartisan', closesOn: '2025-06-02', closesTime: '12:00' }],
      FILING,
    ),
  ],
};
