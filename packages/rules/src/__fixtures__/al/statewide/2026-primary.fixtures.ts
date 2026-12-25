import type { RulesFixture } from '../../../types.ts';
import type { Office } from './offices.ts';
import {
  GOVERNOR,
  PSC_PLACE_1,
  PSC_PLACE_2,
  QUADRENNIAL_OFFICES,
  SENATOR,
  SOURCE_2026,
  US_REPRESENTATIVE,
  US_SENATOR,
  cases,
  cycle,
} from './offices.ts';

// The Secretary of State's 2026 Administrative Calendar: the year's three elections, the primary on
// the Tuesday before Memorial Day under Act 2025-283, and the party candidates' last day to file a
// declaration of candidacy with the party.
const QUOTE_DATES =
  'Alabama Statewide Primary Election - May 19, 2026 Primary Runoff Election - June 16, 2026 General Election - November 3, 2026';
const QUOTE_DECLARATION =
  'Candidates seeking nomination by a party primary must file declaration of candidacy with state party chairman (if seeking federal, state, circuit, district, or legislative office) or county party chairman (if seeking county office) no later than this day by 5 PM; 116 days before the election. [§ 17-13-5(a)] Friday, January 23, 2026';
const OFFICES: readonly (readonly [string, Office])[] = [
  ...QUADRENNIAL_OFFICES,
  ['psc-place-1', PSC_PLACE_1],
  ['psc-place-2', PSC_PLACE_2],
  ['us-house', US_REPRESENTATIVE],
  ['us-senate', US_SENATOR],
];
const YEAR = cycle('2026-05-19', '2026-06-16', '2026-11-03');

export const fixture: RulesFixture = {
  state: 'AL',
  source: SOURCE_2026,
  contests: [
    { id: 'al-2026-governor-contests', office: GOVERNOR, year: 2026, expect: YEAR, quote: QUOTE_DATES },
    { id: 'al-2026-senate-contests', office: SENATOR, year: 2026, expect: YEAR, quote: QUOTE_DATES },
    {
      id: 'al-2026-psc-place-2-contests',
      office: PSC_PLACE_2,
      year: 2026,
      expect: YEAR,
      quote: QUOTE_DATES,
    },
    {
      id: 'al-2026-us-senate-contests',
      office: US_SENATOR,
      year: 2026,
      expect: YEAR,
      quote: QUOTE_DATES,
    },
  ],
  cases: cases(
    2026,
    { date: '2026-05-19', kind: 'primary', party: 'democratic' },
    OFFICES,
    'declaration',
    { track: 'party_primary', opensOn: 'not_set_by_law', closesOn: '2026-01-23', closesTime: '17:00' },
    QUOTE_DECLARATION,
  ),
};
