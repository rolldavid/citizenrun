// The county offices' 2024-08-13 partisan primary and 2024-11-05 general election, as the Oneida
// County Clerk's Type A notice publishes the nomination paper window (Wis. Stat. 8.15(1),
// 8.20(8)(a)). The last filing day moved: June 1, 2024 was a Saturday, so the papers were due on
// Monday, June 3 (990.001(4)(c)). The parties are those of the clerk's notice of the same primary,
// which the part cites.
import type { RulesFixture } from '../../../types.ts';
import { ONEIDA_FALL_2024, partisanYear } from './calendars.ts';
import { CLERK_ONEIDA, DA_ONEIDA, REGISTER_ONEIDA, TREASURER_ONEIDA } from './offices.ts';

const ELECTIONS =
  'NOTICE IS FURTHER GIVEN that a primary election will be held in the towns, villages, cities, wards, and election districts of the State of Wisconsin on Tuesday, August 13, 2024, and an election will be held on Tuesday, November 5, 2024.';
const OFFICERS =
  'Seventy-one District Attorneys, each for the term of four years … County Officers for each county, for a term of 4 years, to succeed the present incumbents in the office of County Clerk, Treasurer, Register of Deeds, and Surveyor';
const PAPERS =
  'The first day to circulate nomination papers is April 15, 2024, and the final day for filing nomination papers is 5:00 p.m. on Monday, June 3, 2024. … All county partisan office candidates file with their respective county clerk.';

const WINDOW = {
  petitionOpens: '2024-04-15',
  closesOn: '2024-06-03',
  petitionDue: '2024-06-03',
  closesTime: '17:00',
} as const;

const PARTIES = ['constitution', 'democratic', 'libertarian', 'republican'];

const OFFICES = [CLERK_ONEIDA, TREASURER_ONEIDA, REGISTER_ONEIDA, DA_ONEIDA];

export const fixture: RulesFixture = {
  state: 'WI',
  source: ONEIDA_FALL_2024,
  contests: OFFICES.map((office) => ({
    id: `wi-2024-contests-${office.templateKey}-oneida`,
    office,
    year: 2024,
    expect: partisanYear('2024-08-13', '2024-11-05', PARTIES),
    quote: `${ELECTIONS} … ${OFFICERS}`,
  })),
  cases: OFFICES.flatMap((office) => [
    {
      id: `wi-2024-primary-${office.templateKey}-oneida`,
      office,
      contest: { date: '2024-08-13', kind: 'primary', party: 'democratic' } as const,
      expect: [{ track: 'party_primary', ...WINDOW }] as const,
      quote: `${OFFICERS} … ${PAPERS}`,
    },
    {
      id: `wi-2024-general-${office.templateKey}-oneida`,
      office,
      contest: { date: '2024-11-05', kind: 'general', party: null } as const,
      expect: [{ track: 'independent', ...WINDOW }] as const,
      quote: `${OFFICERS} … ${PAPERS}`,
    },
  ]),
};
