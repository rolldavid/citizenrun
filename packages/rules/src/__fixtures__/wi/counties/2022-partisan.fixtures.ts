// The county offices' 2022-08-09 partisan primary and 2022-11-08 general election, as the Rusk County
// Clerk's Type A notice publishes the nomination paper window (Wis. Stat. 8.15(1), 8.20(8)(a)). No
// date of the year moved: June 1, 2022 was a Wednesday. The parties are those of the Oneida County
// Clerk's sample ballots of the same primary, which the part cites.
import type { RulesFixture } from '../../../types.ts';
import { RUSK_FALL_2022, partisanYear } from './calendars.ts';
import { SHERIFF_RUSK } from './offices.ts';

const ELECTIONS =
  'Partisan Primary – August 9, 2022 … General Election – November 8, 2022 … County Officers for each county, for a term of 4 years, to succeed the present incumbents in the office of Sheriff, Coroner, and Clerk of Courts';
const PAPERS =
  'County Officers for each county, for a term of 4 years, to succeed the present incumbents in the office of Sheriff, Coroner, and Clerk of Courts … The first day to circulate nomination papers is April 15, 2022, and the final day for filing nomination papers is 5:00 p.m. on Wednesday, June 1, 2022. … All county partisan office candidates file with their respective county clerk.';

const WINDOW = {
  petitionOpens: '2022-04-15',
  closesOn: '2022-06-01',
  petitionDue: '2022-06-01',
  closesTime: '17:00',
} as const;

export const fixture: RulesFixture = {
  state: 'WI',
  source: RUSK_FALL_2022,
  contests: [
    {
      id: 'wi-2022-contests-sheriff-rusk',
      office: SHERIFF_RUSK,
      year: 2022,
      expect: partisanYear('2022-08-09', '2022-11-08', [
        'constitution',
        'democratic',
        'libertarian',
        'republican',
      ]),
      quote: ELECTIONS,
    },
  ],
  cases: [
    {
      id: 'wi-2022-primary-sheriff-rusk',
      office: SHERIFF_RUSK,
      contest: { date: '2022-08-09', kind: 'primary', party: 'republican' },
      expect: [{ track: 'party_primary', ...WINDOW }],
      quote: PAPERS,
    },
    {
      id: 'wi-2022-general-sheriff-rusk',
      office: SHERIFF_RUSK,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [{ track: 'independent', ...WINDOW }],
      quote: PAPERS,
    },
  ],
};
