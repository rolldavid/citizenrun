import type { RulesFixture } from '../../../types.ts';
import { SOURCE_2024_INDEPENDENT, YEAR_2024, cases } from './offices.ts';

// The Secretary of State's release of 30 August 2024: an independent's petition was due by noon on
// Monday, 5 August 2024, the day before the primary (K.S.A. 25-305(b)). The general of 5 November
// is the date of the release of 29 August 2024 (2024-canvass).
const QUOTE =
  'Mr. Kennedy met the candidate filing deadline of Monday, August 5, by noon, submitting the necessary petition.';

export const fixture: RulesFixture = {
  state: 'KS',
  source: SOURCE_2024_INDEPENDENT,
  contests: [],
  cases: cases(
    2024,
    { date: '2024-11-05', kind: 'general', party: null },
    YEAR_2024,
    'independent',
    { track: 'independent', closesOn: '2024-08-05', closesTime: '12:00' },
    QUOTE,
  ),
};
