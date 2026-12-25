import type { RulesFixture } from '../../../types.ts';
import type { Office } from './offices.ts';
import { PSC_PRESIDENT, SOURCE_2024, US_REPRESENTATIVE, cases, cycle } from './offices.ts';

// The Secretary of State's 2024 Administrative Calendar: the year's elections, with the runoff that
// Act 2023-501 set on the third Tuesday in April, and the party candidates' last day to file a
// declaration of candidacy, a day the same calendar lists as Veterans' Day observed.
const QUOTE_DATES =
  'Presidential Preference Primary Election - March 5, 2024 Alabama Statewide Primary Election - March 5, 2024 Primary Runoff Election - April 16, 2024 General Election - November 5, 2024';
const QUOTE_DECLARATION =
  'Candidates seeking nomination by a party primary must file declaration of candidacy with state party chairman (if seeking federal, state, circuit, district, or legislative office) or county party chairman (if seeking county office) no later than this day by 5PM; 116 days before the election. [§ 17-13-5(a)] Friday, November 10, 2023';
const OFFICES: readonly (readonly [string, Office])[] = [
  ['psc-president', PSC_PRESIDENT],
  ['us-house', US_REPRESENTATIVE],
];
const YEAR = cycle('2024-03-05', '2024-04-16', '2024-11-05');

export const fixture: RulesFixture = {
  state: 'AL',
  source: SOURCE_2024,
  contests: [
    {
      id: 'al-2024-psc-president-contests',
      office: PSC_PRESIDENT,
      year: 2024,
      expect: YEAR,
      quote: QUOTE_DATES,
    },
    {
      id: 'al-2024-us-house-contests',
      office: US_REPRESENTATIVE,
      year: 2024,
      expect: YEAR,
      quote: QUOTE_DATES,
    },
  ],
  cases: cases(
    2024,
    { date: '2024-03-05', kind: 'primary', party: 'republican' },
    OFFICES,
    'declaration',
    { track: 'party_primary', opensOn: 'not_set_by_law', closesOn: '2023-11-10', closesTime: '17:00' },
    QUOTE_DECLARATION,
  ),
};
