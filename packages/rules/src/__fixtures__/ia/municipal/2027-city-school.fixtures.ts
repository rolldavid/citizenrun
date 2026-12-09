// The State of Iowa Election Calendar for 2025 to 2027, as the Story County Auditor publishes it:
// the regular city and school election of November 2, 2027, with filing from August 23 to
// September 16 for the cities with no primary provisions.
import type { RulesFixture } from '../../../types.ts';
import { petitionCases, regularContests } from './offices.ts';

const ROW =
  'Regular City/School November 2 August 23 – September 16 (for all other cities) Monday, October 18';

export const fixture: RulesFixture = {
  state: 'IA',
  source: {
    title: 'Story County Auditor: State of Iowa Election Calendar 2025 to 2027',
    url: 'https://www.storycountyiowa.gov/DocumentCenter/View/16494/3yr-Election-Calendar-25_27',
    retrievedOn: '2026-12-08',
    sha256: '4e37c8342feda9d5f274b5568fb0f5ee44fad7ef95e788085fbac4f125a15bd7',
  },
  contests: regularContests('ia-2027-muni-regular', 2027, '2027-11-02', ROW),
  cases: petitionCases(
    'ia-2027-muni-petition',
    '2027-11-02',
    { opensOn: '2027-08-23', closesOn: '2027-09-16' },
    ROW,
  ),
};
