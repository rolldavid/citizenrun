import type { RulesFixture } from '../../../types.ts';
import type { Office } from './offices.ts';
import {
  PSC_PLACE_1,
  PSC_PLACE_2,
  QUADRENNIAL_OFFICES,
  SOURCE_2026,
  US_REPRESENTATIVE,
  US_SENATOR,
  cases,
} from './offices.ts';

// The Secretary of State's 2026 Administrative Calendar: an independent candidate's petition for
// the November election is due on the day of the primary.
const QUOTE_PETITION =
  'The last day to file petitions with probate judge for county offices and with Secretary of State for other offices to obtain ballot access as an independent candidate is no later than 5 PM on the day of the primary election. [§ 17-9-3(a)(3)] Tuesday, May 19, 2026';
const OFFICES: readonly (readonly [string, Office])[] = [
  ...QUADRENNIAL_OFFICES,
  ['psc-place-1', PSC_PLACE_1],
  ['psc-place-2', PSC_PLACE_2],
  ['us-house', US_REPRESENTATIVE],
  ['us-senate', US_SENATOR],
];

export const fixture: RulesFixture = {
  state: 'AL',
  source: SOURCE_2026,
  contests: [],
  cases: cases(
    2026,
    { date: '2026-11-03', kind: 'general', party: null },
    OFFICES,
    'petition',
    { track: 'independent', closesOn: '2026-05-19', closesTime: '17:00', petitionDue: null },
    QUOTE_PETITION,
  ),
};
