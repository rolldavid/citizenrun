import type { RulesFixture } from '../../../types.ts';
import type { Office } from './offices.ts';
import {
  PSC_PLACE_1,
  PSC_PLACE_2,
  QUADRENNIAL_OFFICES,
  SOURCE_2022,
  US_REPRESENTATIVE,
  US_SENATOR,
  cases,
} from './offices.ts';

// The Secretary of State's 2022 Administrative Calendar: an independent candidate's petition for
// the November election is due on the day of the primary.
const QUOTE_PETITION =
  'The last day to file petitions with probate judge for county offices and with Secretary of State for other offices to obtain ballot access as an independent candidate is no later than 5 PM on the day of the primary election. (§ 17-9-3) Tuesday, May 24, 2022';
const OFFICES: readonly (readonly [string, Office])[] = [
  ...QUADRENNIAL_OFFICES,
  ['psc-place-1', PSC_PLACE_1],
  ['psc-place-2', PSC_PLACE_2],
  ['us-house', US_REPRESENTATIVE],
  ['us-senate', US_SENATOR],
];

export const fixture: RulesFixture = {
  state: 'AL',
  source: SOURCE_2022,
  contests: [],
  cases: cases(
    2022,
    { date: '2022-11-08', kind: 'general', party: null },
    OFFICES,
    'petition',
    { track: 'independent', closesOn: '2022-05-24', closesTime: '17:00', petitionDue: null },
    QUOTE_PETITION,
  ),
};
