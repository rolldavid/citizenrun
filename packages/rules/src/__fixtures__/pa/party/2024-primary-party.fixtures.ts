// The April 23, 2024 general primary, from the Department of State's 2024 election calendar: its
// table of offices filed with the Secretary names national convention delegates and no State
// committee, so the State committee has no contest in 2024.
import type { RulesFixture } from '../../../types.ts';
import { STATE_COMMITTEE_MEMBER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'PA',
  source: {
    title: '2024 Pennsylvania Election Calendar (Department of State)',
    url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/2024/2024%20Pennsylvania%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'ce87482551d72dd7f42be2e744acfde23125146208c0c5f59d55b14b71c8c106',
  },
  contests: [
    {
      id: 'pa-2024-state-committee-contests',
      office: STATE_COMMITTEE_MEMBER,
      year: 2024,
      expect: [],
      quote:
        'The filing fees and the number of signatures that are required on nomination petitions for offices to be filled at the 2024 elections are as follows: … 8. Representative in the General Assembly $100 300 9. Delegate to a National Party Convention $25 250 10. Alternate Delegate to a National Party Convention $25 250 … April 23: GENERAL PRIMARY',
    },
  ],
  cases: [],
};
