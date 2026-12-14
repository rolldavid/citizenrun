// The county offices' 2026-08-11 partisan primary and 2026-11-03 general election, as the Oneida
// County Clerk's Type A notice publishes the nomination paper window (Wis. Stat. 8.15(1),
// 8.20(8)(a)). No date of the year moved: June 1, 2026 was a Monday. The parties are those of the
// clerk's notice of the same primary, which the part cites.
import type { RulesFixture } from '../../../types.ts';
import { ONEIDA_FALL_2026, partisanYear } from './calendars.ts';
import { CLERK_OF_COURT_ONEIDA, SHERIFF_ONEIDA } from './offices.ts';

const ELECTIONS =
  'A primary election will be held in the towns, villages, cities, wards, and election districts of the County of Oneida, State of Wisconsin on Tuesday, August 11, 2026, and an election will be held on Tuesday, November 3, 2026.';
const OFFICERS =
  'County Officers for each county, for a term of 4 years, to succeed the present incumbents in the office of Sheriff and Clerk of Courts';
const PAPERS =
  'The first day to circulate nomination papers is April 15, 2026, and the final day for filing nomination papers is 5:00 p.m. on Monday, June 1, 2026. … All county partisan office candidates file with their respective county clerk.';

const WINDOW = {
  petitionOpens: '2026-04-15',
  closesOn: '2026-06-01',
  petitionDue: '2026-06-01',
  closesTime: '17:00',
} as const;

const PARTIES = ['constitution', 'democratic', 'green', 'libertarian', 'republican'];

const OFFICES = [SHERIFF_ONEIDA, CLERK_OF_COURT_ONEIDA];

export const fixture: RulesFixture = {
  state: 'WI',
  source: ONEIDA_FALL_2026,
  contests: OFFICES.map((office) => ({
    id: `wi-2026-contests-${office.templateKey}-oneida`,
    office,
    year: 2026,
    expect: partisanYear('2026-08-11', '2026-11-03', PARTIES),
    quote: `${ELECTIONS} … ${OFFICERS}`,
  })),
  cases: OFFICES.flatMap((office) => [
    {
      id: `wi-2026-primary-${office.templateKey}-oneida`,
      office,
      contest: { date: '2026-08-11', kind: 'primary', party: 'republican' } as const,
      expect: [{ track: 'party_primary', ...WINDOW }] as const,
      quote: `${OFFICERS} … ${PAPERS}`,
    },
    {
      id: `wi-2026-general-${office.templateKey}-oneida`,
      office,
      contest: { date: '2026-11-03', kind: 'general', party: null } as const,
      expect: [{ track: 'independent', ...WINDOW }] as const,
      quote: `${OFFICERS} … ${PAPERS}`,
    },
  ]),
};
