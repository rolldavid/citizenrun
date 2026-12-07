// The county candidates' nomination papers for the August 8, 2026 primary, as the Office of
// Elections' 2026 candidate's manual publishes their dates (PIPE-rules-fixtures). February 1, 2026
// was a Sunday, so the first working day of February, from which the papers are made available
// (HRS § 12-2.5), was Monday, February 2: the year's published roll.
import type { RulesFixture } from '../../../types.ts';
import { HAWAII_COUNCIL, KAUAI_COUNCIL, MAUI_COUNCIL_EAST_MAUI, MAUI_MAYOR } from './offices.ts';
import { MANUAL_2026 } from './sources.ts';

const PRIMARY = { date: '2026-08-08', kind: 'primary', party: null } as const;
const FILING = [
  {
    track: 'nonpartisan',
    opensOn: '2026-02-02',
    closesOn: '2026-06-02',
    closesTime: '16:30',
    withdrawalDeadline: '2026-06-03',
  },
] as const;
const QUOTE =
  'For the 2026 Elections, candidates may begin to apply and receive nomination papers on February 2. Completed nomination papers must be filed by June 2, 2026, 4:30 PM, in order to become a candidate and appear on the ballot. … Candidates who have filed a nomination paper may withdraw their candidacy for any reason by 4:30 PM on June 3, 2026.';

export const fixture: RulesFixture = {
  state: 'HI',
  source: MANUAL_2026,
  contests: [],
  cases: [
    {
      id: 'hi-2026-primary-hawaii-county-council',
      office: HAWAII_COUNCIL,
      contest: PRIMARY,
      expect: FILING,
      quote: QUOTE,
    },
    {
      id: 'hi-2026-primary-maui-county-mayor',
      office: MAUI_MAYOR,
      contest: PRIMARY,
      expect: FILING,
      quote: QUOTE,
    },
    {
      id: 'hi-2026-primary-maui-county-council',
      office: MAUI_COUNCIL_EAST_MAUI,
      contest: PRIMARY,
      expect: FILING,
      quote: QUOTE,
    },
    {
      id: 'hi-2026-primary-kauai-county-council',
      office: KAUAI_COUNCIL,
      contest: PRIMARY,
      expect: FILING,
      quote: QUOTE,
    },
  ],
};
