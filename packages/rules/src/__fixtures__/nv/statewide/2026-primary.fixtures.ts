// The June 9, 2026 primary as Clark County Election Department's 2026 dates publish the non-judicial
// filing period for county, city and state offices (Monday, March 2 to 5 p.m. on Friday, March 13,
// NRS 293.177(1)(b)) and the last day to withdraw, Tuesday, March 24: seven days after the close,
// excluding Saturdays, Sundays and holidays (NRS 293.202(1)).
import type { RulesFixture } from '../../../types.ts';
import { CLARK_2026 } from './calendars.ts';
import { EXECUTIVES, legislatorsOf } from './offices.ts';

const PRIMARY = { date: '2026-06-09', kind: 'primary', party: 'democratic' } as const;
export const WINDOW_2026 =
  '3/2/26 to 3/13/26 Mon to Fri Non-Judicial Candidate Filing (County, City, and State): Period during which non-judicial candidates may file to run for office in 2026. First Mon. in March to 5pm on the second Fri. after the first Mon. in March.';
const WITHDRAWAL =
  '3/24/26 Tue Last Day to Withdraw Non-City Candidacy (Non-Judicial): A withdrawal of candidacy for a non-city office must be in writing and the candidate must present it in person to the filing officer.';

const OFFICES = [...EXECUTIVES, ...legislatorsOf(2026)];

export const fixture: RulesFixture = {
  state: 'NV',
  source: CLARK_2026,
  contests: [],
  cases: [
    ...OFFICES.map(([name, office]) => ({
      id: `nv-2026-primary-${name}-declaration`,
      office,
      contest: PRIMARY,
      expect: [
        {
          track: 'party_primary' as const,
          opensOn: '2026-03-02',
          closesOn: '2026-03-13',
          closesTime: '17:00',
        },
      ],
      quote: WINDOW_2026,
    })),
    ...OFFICES.map(([name, office]) => ({
      id: `nv-2026-primary-${name}-withdrawal`,
      office,
      contest: PRIMARY,
      expect: [{ track: 'party_primary' as const, withdrawalDeadline: '2026-03-24' }],
      quote: WITHDRAWAL,
    })),
  ],
};
