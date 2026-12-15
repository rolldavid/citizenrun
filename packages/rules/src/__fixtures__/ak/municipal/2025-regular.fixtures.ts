// Wasilla's regular election of 2025-10-07, the first Tuesday of October (AS 29.26.040), as its
// official results publish it.
import type { RulesFixture } from '../../../types.ts';
import { WASILLA_2025 } from './calendars.ts';
import { FIRST_CLASS_COUNCIL } from './offices.ts';

const CONTEST = { date: '2025-10-07', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'AK',
  source: WASILLA_2025,
  contests: [
    {
      id: 'ak-2025-regular-first-class-council',
      office: FIRST_CLASS_COUNCIL,
      year: 2025,
      expect: [CONTEST],
      quote: 'City of Wasilla, Alaska - Official Results - October 7, 2025, Regular Election',
    },
  ],
  cases: [],
};
