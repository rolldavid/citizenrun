// 2024 is an even year: its calendar's primary and general elect no judge, because justices,
// judges and magisterial district judges are elected at the municipal election of an odd year
// (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { COMMON_PLEAS_ALLEGHENY, DISTRICT_JUDGE_ALLEGHENY, SUPERIOR_COURT } from './offices.ts';

const DATES = 'GENERAL PRIMARY April 23 … GENERAL ELECTION November 5 … The filing fees and the number of signatures that are required on nomination petitions for offices to be filled at the 2024 elections are as follows:';

export const fixture: RulesFixture = {
  state: 'PA',
  source: {
    title: 'Department of State, 2024 Pennsylvania Election Calendar',
    url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/2024/2024%20Pennsylvania%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'ce87482551d72dd7f42be2e744acfde23125146208c0c5f59d55b14b71c8c106',
  },
  contests: [
    {
      id: 'pa-2024-superior-court-not-up',
      office: SUPERIOR_COURT,
      year: 2024,
      expect: [],
      quote: DATES,
    },
    {
      id: 'pa-2024-common-pleas-allegheny-not-up',
      office: COMMON_PLEAS_ALLEGHENY,
      year: 2024,
      expect: [],
      quote: DATES,
    },
    {
      id: 'pa-2024-district-judge-not-up',
      office: DISTRICT_JUDGE_ALLEGHENY,
      year: 2024,
      expect: [],
      quote: DATES,
    },
  ],
  cases: [],
};
