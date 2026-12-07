// The county candidates' nomination papers for the August 13, 2022 primary, as the Office of
// Elections' 2022 candidate's manual publishes their dates (PIPE-rules-fixtures). The papers were
// made available from the first working day of March that year (HRS § 12-2.5 as L 2021, c 14
// amended it).
import type { RulesFixture } from '../../../types.ts';
import { HAWAII_COUNCIL, KAUAI_COUNCIL, KAUAI_MAYOR, MAUI_MAYOR } from './offices.ts';
import { MANUAL_2022 } from './sources.ts';

const PRIMARY = { date: '2022-08-13', kind: 'primary', party: null } as const;
const FILING = [
  {
    track: 'nonpartisan',
    opensOn: '2022-03-01',
    closesOn: '2022-06-07',
    closesTime: '16:30',
    withdrawalDeadline: '2022-06-08',
  },
] as const;
const QUOTE =
  'For the 2022 Elections, candidates may begin to apply and receive nomination papers on March 1. Completed nomination papers must be filed by June 7, 2022, 4:30 PM, in order to become a candidate and appear on the ballot. … Candidates who have filed a nomination paper may withdraw their candidacy for any reason by 4:30 PM on June 8, 2022.';

export const fixture: RulesFixture = {
  state: 'HI',
  source: MANUAL_2022,
  contests: [],
  cases: [
    {
      id: 'hi-2022-primary-hawaii-county-council',
      office: HAWAII_COUNCIL,
      contest: PRIMARY,
      expect: FILING,
      quote: QUOTE,
    },
    {
      id: 'hi-2022-primary-maui-county-mayor',
      office: MAUI_MAYOR,
      contest: PRIMARY,
      expect: FILING,
      quote: QUOTE,
    },
    {
      id: 'hi-2022-primary-kauai-county-mayor',
      office: KAUAI_MAYOR,
      contest: PRIMARY,
      expect: FILING,
      quote: QUOTE,
    },
    {
      id: 'hi-2022-primary-kauai-county-council',
      office: KAUAI_COUNCIL,
      contest: PRIMARY,
      expect: FILING,
      quote: QUOTE,
    },
  ],
};
