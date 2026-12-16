import type { RulesFixture } from '../../../types.ts';
import type { Office } from './offices.ts';
import { PSC_PRESIDENT, SOURCE_2024, US_REPRESENTATIVE, cases } from './offices.ts';

// The Secretary of State's 2024 Administrative Calendar: an independent candidate's petition for
// the November election is due on the day of the primary.
const QUOTE_PETITION =
  'The last day to file petitions with probate judge for county offices and with Secretary of State for other offices to obtain ballot access as an independent candidate is no later than 5PM on the day of the primary election. (§ 17-9-3) Tuesday, March 5, 2024';
const OFFICES: readonly (readonly [string, Office])[] = [
  ['psc-president', PSC_PRESIDENT],
  ['us-house', US_REPRESENTATIVE],
];

export const fixture: RulesFixture = {
  state: 'AL',
  source: SOURCE_2024,
  contests: [],
  cases: cases(
    2024,
    { date: '2024-11-05', kind: 'general', party: null },
    OFFICES,
    'petition',
    { track: 'independent', closesOn: '2024-03-05', closesTime: '17:00', petitionDue: null },
    QUOTE_PETITION,
  ),
};
