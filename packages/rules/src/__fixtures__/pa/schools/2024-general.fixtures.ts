// The 2024 calendar of the Department of State: a general primary and a general election, at which
// no school director is elected (school directors are elected at the municipal election), so the
// family's office has no contest in 2024.
import type { RulesFixture } from '../../../types.ts';
import { SCHOOL_DIRECTORS } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'PA',
  source: {
    title: 'Pennsylvania Department of State, 2024 Presidential Election Calendar',
    url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/2024/2024%20Pennsylvania%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'ce87482551d72dd7f42be2e744acfde23125146208c0c5f59d55b14b71c8c106',
  },
  contests: [
    {
      id: 'pa-2024-contests-schoolDirectors',
      office: SCHOOL_DIRECTORS,
      year: 2024,
      expect: [],
      quote: 'GENERAL PRIMARY April 23 … GENERAL ELECTION November 5',
    },
  ],
  cases: [],
};
