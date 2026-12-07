// The county candidates' nomination papers for the August 10, 2024 primary, as the Office of
// Elections' 2024 candidate's manual publishes their dates (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import {
  HAWAII_MAYOR,
  HAWAII_PROSECUTOR,
  HONOLULU_PROSECUTOR,
  KAUAI_PROSECUTOR,
  MAUI_COUNCIL_EAST_MAUI,
} from './offices.ts';
import { MANUAL_2024 } from './sources.ts';

const PRIMARY = { date: '2024-08-10', kind: 'primary', party: null } as const;
const FILING = [
  {
    track: 'nonpartisan',
    opensOn: '2024-02-01',
    closesOn: '2024-06-04',
    closesTime: '16:30',
    withdrawalDeadline: '2024-06-05',
  },
] as const;
const QUOTE =
  'For the 2024 Elections, candidates may begin to apply and receive nomination papers on February 1. Completed nomination papers must be filed by June 4, 2024, 4:30 PM, in order to become a candidate and appear on the ballot. … Candidates who have filed a nomination paper may withdraw their candidacy for any reason by 4:30 PM on June 5, 2024.';

export const fixture: RulesFixture = {
  state: 'HI',
  source: MANUAL_2024,
  contests: [],
  cases: [
    {
      id: 'hi-2024-primary-hawaii-county-mayor',
      office: HAWAII_MAYOR,
      contest: PRIMARY,
      expect: FILING,
      quote: QUOTE,
    },
    {
      id: 'hi-2024-primary-hawaii-county-prosecuting-attorney',
      office: HAWAII_PROSECUTOR,
      contest: PRIMARY,
      expect: FILING,
      quote: QUOTE,
    },
    {
      id: 'hi-2024-primary-maui-county-council',
      office: MAUI_COUNCIL_EAST_MAUI,
      contest: PRIMARY,
      expect: FILING,
      quote: QUOTE,
    },
    {
      id: 'hi-2024-primary-honolulu-prosecuting-attorney',
      office: HONOLULU_PROSECUTOR,
      contest: PRIMARY,
      expect: FILING,
      quote: QUOTE,
    },
    {
      id: 'hi-2024-primary-kauai-county-prosecuting-attorney',
      office: KAUAI_PROSECUTOR,
      contest: PRIMARY,
      expect: FILING,
      quote: QUOTE,
    },
  ],
};
