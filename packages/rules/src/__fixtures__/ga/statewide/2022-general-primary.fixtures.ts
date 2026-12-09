import type { RulesFixture } from '../../../types.ts';
import type { Office } from './offices.ts';
import {
  BIENNIAL_OFFICES,
  EXECUTIVE_OFFICES,
  GOVERNOR,
  US_SENATOR,
  cases,
  cycle,
} from './offices.ts';

// The 2022 State Elections & Voter Registration Calendar, as Decatur County publishes it: the
// year's elections table and the first and last days of qualifying.
const QUOTE_DATES =
  'General Primary Election, Nonpartisan General Election and Special Election Date April 25, 2022 May 24, 2022 General Primary Election, Nonpartisan General Election and Special Election Runoff Date April 25, 2022 June 21, 2022 General Primary Election Runoff Date for Federal Races May 23, 2022 June 21, 2022 General Election/Special Election Date October 10, 2022 November 8, 2022 General Election/Special Election Runoff Date October 10, 2022 December 6, 2022';
const QUOTE_OPENS =
  'March 7, 2022 9:00 A.M. Earliest day to qualify for Primary/Nonpartisan and Independent/Political Body Candidates for November General Election. O.C.G.A. § 21-2-153(c)(1)(A)';
const QUOTE_CLOSES =
  'March 11, 2022 12:00 Noon Last day to qualify for Primary/Nonpartisan and Independent/Political Body Candidates for November General Election. O.C.G.A. § 21-2-153(c)(1)(A)';
const OFFICES: readonly (readonly [string, Office])[] = [
  ...EXECUTIVE_OFFICES,
  ...BIENNIAL_OFFICES,
  ['us-senate', US_SENATOR],
];
const PRIMARY = { date: '2022-05-24', kind: 'primary', party: 'democratic' } as const;

export const fixture: RulesFixture = {
  state: 'GA',
  source: {
    title: '2022 State Elections & Voter Registration Calendar',
    url: 'https://decaturcountyga.gov/wp-content/uploads/2021/05/2022-State-Short-Calendar.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'e111cf8a154c53a261abe50cbf2ab7d7578a649a87971be678f5a52b96436d3d',
  },
  contests: [
    {
      id: 'ga-2022-governor-contests',
      office: GOVERNOR,
      year: 2022,
      expect: cycle('2022-05-24', '2022-06-21', '2022-11-08', '2022-12-06'),
      quote: QUOTE_DATES,
    },
  ],
  cases: [
    ...cases(
      2022,
      PRIMARY,
      OFFICES,
      'primary-opens',
      { track: 'party_primary', opensOn: '2022-03-07' },
      QUOTE_OPENS,
    ),
    ...cases(
      2022,
      PRIMARY,
      OFFICES,
      'primary',
      { track: 'party_primary', closesOn: '2022-03-11', closesTime: '12:00' },
      QUOTE_CLOSES,
    ),
  ],
};
