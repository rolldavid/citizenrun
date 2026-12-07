// 2026 is an even year: its calendar's primary and general elect no judge, because justices,
// judges and magisterial district judges are elected at the municipal election of an odd year
// (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { COMMON_PLEAS_ALLEGHENY, DISTRICT_JUDGE_ALLEGHENY, SUPERIOR_COURT } from './offices.ts';

const DATES = 'Tuesday, May 19, 2026 General Primary General Primary. Polls shall remain open continuously between the hours of 7:00 AM and 8:00 PM. … Tuesday, November 3, 2026 General Election General Election. Polls shall remain open continuously between the hours of 7:00 AM and 8:00 PM. … The filing fees and the number of signatures that are required on nomination petitions for offices to be filled at the 2026 Elections are as follows:';

export const fixture: RulesFixture = {
  state: 'PA',
  source: {
    title: 'Department of State, 2026 General Election Calendar',
    url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/2026/2026-general-election-calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '338f1b949be336251ec9ebd5c9aace1d57a68fecb78185121ba2172d6e9b8b25',
  },
  contests: [
    {
      id: 'pa-2026-superior-court-not-up',
      office: SUPERIOR_COURT,
      year: 2026,
      expect: [],
      quote: DATES,
    },
    {
      id: 'pa-2026-common-pleas-allegheny-not-up',
      office: COMMON_PLEAS_ALLEGHENY,
      year: 2026,
      expect: [],
      quote: DATES,
    },
    {
      id: 'pa-2026-district-judge-not-up',
      office: DISTRICT_JUDGE_ALLEGHENY,
      year: 2026,
      expect: [],
      quote: DATES,
    },
  ],
  cases: [],
};
