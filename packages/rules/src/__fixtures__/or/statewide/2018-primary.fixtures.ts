// The May 15, 2018 primary as the Secretary of State's 2018 timeline publishes its candidate filing
// deadlines: the first day (the 250th before the primary), the last day (the 70th) and the last day
// to withdraw (the 67th). The Governor, the Labor Commissioner and the Legislature were elected.
import type { RulesFixture } from '../../../types.ts';
import { TIMELINE_2018 } from './calendars.ts';
import { GOVERNOR_YEAR, LABOR_COMMISSIONER, LEGISLATORS } from './offices.ts';

const PRIMARY = { date: '2018-05-15', kind: 'primary', party: 'democratic' } as const;
const QUOTE =
  'Begins: September 7, 2017 249.037 Last Day: March 6, 2018 249.037 Withdrawal: March 9, 2018 249.170';
const DATES = {
  opensOn: '2017-09-07',
  closesOn: '2018-03-06',
  withdrawalDeadline: '2018-03-09',
} as const;

export const fixture: RulesFixture = {
  state: 'OR',
  source: TIMELINE_2018,
  contests: [],
  cases: [
    ...[...GOVERNOR_YEAR, ...LEGISLATORS].map(([name, office]) => ({
      id: `or-2018-primary-${name}-declaration`,
      office,
      contest: PRIMARY,
      expect: [{ track: 'party_primary' as const, ...DATES }],
      quote: QUOTE,
    })),
    {
      id: 'or-2018-primary-labor-commissioner-declaration',
      office: LABOR_COMMISSIONER,
      contest: { date: '2018-05-15', kind: 'primary', party: null },
      expect: [{ track: 'nonpartisan', ...DATES }],
      quote: QUOTE,
    },
  ],
};
