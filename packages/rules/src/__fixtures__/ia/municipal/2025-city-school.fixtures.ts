// The State of Iowa Election Calendar for 2025 to 2027, as the Story County Auditor publishes it:
// the regular city and school election of November 4, 2025, with filing from August 25 to
// September 18 for the cities with no primary provisions.
import type { RulesFixture } from '../../../types.ts';
import { petitionCases, regularContests } from './offices.ts';

const ROW =
  'Regular City/School November 4 August 25 – September 18 (for all other cities) Monday, October 20';

export const fixture: RulesFixture = {
  state: 'IA',
  source: {
    title: 'Story County Auditor: State of Iowa Election Calendar 2025 to 2027',
    url: 'https://www.storycountyiowa.gov/DocumentCenter/View/16494/3yr-Election-Calendar-25_27',
    retrievedOn: '2026-12-08',
    sha256: '4e37c8342feda9d5f274b5568fb0f5ee44fad7ef95e788085fbac4f125a15bd7',
  },
  contests: regularContests('ia-2025-muni-regular', 2025, '2025-11-04', ROW),
  cases: petitionCases(
    'ia-2025-muni-petition',
    '2025-11-04',
    { opensOn: '2025-08-25', closesOn: '2025-09-18' },
    ROW,
  ),
};
