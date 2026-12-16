// Wasilla's regular election of 2026-10-06, the first Tuesday of October (AS 29.26.040), as its
// official results publish it.
import type { RulesFixture } from '../../../types.ts';
import { WASILLA_2026 } from './calendars.ts';
import { FIRST_CLASS_COUNCIL } from './offices.ts';

const CONTEST = { date: '2026-10-06', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'AK',
  source: WASILLA_2026,
  contests: [
    {
      id: 'ak-2026-regular-first-class-council',
      office: FIRST_CLASS_COUNCIL,
      year: 2026,
      expect: [CONTEST],
      quote: 'City of Wasilla, Alaska - Official Results - October 6, 2026, Regular Election',
    },
  ],
  cases: [],
};
