import type { RulesFixture } from '../../../types.ts';
import type { Office } from './offices.ts';
import {
  GOVERNOR,
  PSC_PLACE_1,
  PSC_PLACE_2,
  QUADRENNIAL_OFFICES,
  SENATOR,
  SOURCE_2022,
  US_REPRESENTATIVE,
  US_SENATOR,
  cases,
  cycle,
} from './offices.ts';

// The Secretary of State's 2022 Administrative Calendar: the year's three elections and the party
// candidates' last day to file a declaration of candidacy with the party.
const QUOTE_DATES =
  'Alabama Statewide Primary Election - May 24, 2022 Primary Runoff Election - June 21, 2022 General Election - November 8, 2022';
const QUOTE_DECLARATION =
  'Candidates seeking nomination by a party primary must file declaration of candidacy with state party chairman (if seeking federal, state, circuit, district, or legislative office) or county party chairman (if seeking county office) no later than this day by 5 PM; 116 days before the election. [§ 17-13-5(a)] Friday, January 28, 2022';
const OFFICES: readonly (readonly [string, Office])[] = [
  ...QUADRENNIAL_OFFICES,
  ['psc-place-1', PSC_PLACE_1],
  ['psc-place-2', PSC_PLACE_2],
  ['us-house', US_REPRESENTATIVE],
  ['us-senate', US_SENATOR],
];
const YEAR = cycle('2022-05-24', '2022-06-21', '2022-11-08');

export const fixture: RulesFixture = {
  state: 'AL',
  source: SOURCE_2022,
  contests: [
    { id: 'al-2022-governor-contests', office: GOVERNOR, year: 2022, expect: YEAR, quote: QUOTE_DATES },
    { id: 'al-2022-senate-contests', office: SENATOR, year: 2022, expect: YEAR, quote: QUOTE_DATES },
    {
      id: 'al-2022-psc-place-1-contests',
      office: PSC_PLACE_1,
      year: 2022,
      expect: YEAR,
      quote: QUOTE_DATES,
    },
    {
      id: 'al-2022-us-house-contests',
      office: US_REPRESENTATIVE,
      year: 2022,
      expect: YEAR,
      quote: QUOTE_DATES,
    },
  ],
  cases: cases(
    2022,
    { date: '2022-05-24', kind: 'primary', party: 'republican' },
    OFFICES,
    'declaration',
    { track: 'party_primary', opensOn: 'not_set_by_law', closesOn: '2022-01-28', closesTime: '17:00' },
    QUOTE_DECLARATION,
  ),
};
