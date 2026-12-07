// The 2026 calendar of the Department of State: a general primary and a general election, at which
// no school director is elected (school directors are elected at the municipal election), so the
// family's office has no contest in 2026.
import type { RulesFixture } from '../../../types.ts';
import { SCHOOL_DIRECTORS } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'PA',
  source: {
    title: 'Pennsylvania Department of State, 2026 General Election Calendar',
    url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/2026/2026-general-election-calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '338f1b949be336251ec9ebd5c9aace1d57a68fecb78185121ba2172d6e9b8b25',
  },
  contests: [
    {
      id: 'pa-2026-contests-schoolDirectors',
      office: SCHOOL_DIRECTORS,
      year: 2026,
      expect: [],
      quote: 'GENERAL PRIMARY … May 19 … GENERAL ELECTION … November 3',
    },
  ],
  cases: [],
};
