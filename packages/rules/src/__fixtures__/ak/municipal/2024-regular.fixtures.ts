// Wasilla's regular election of 2024-10-01, the first Tuesday of October (AS 29.26.040), as its
// official results publish it.
import type { RulesFixture } from '../../../types.ts';
import { WASILLA_2024 } from './calendars.ts';
import { FIRST_CLASS_COUNCIL } from './offices.ts';

const CONTEST = { date: '2024-10-01', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'AK',
  source: WASILLA_2024,
  contests: [
    {
      id: 'ak-2024-regular-first-class-council',
      office: FIRST_CLASS_COUNCIL,
      year: 2024,
      expect: [CONTEST],
      quote: 'City of Wasilla, Alaska - Official Results - October 1, 2024, Regular Election',
    },
  ],
  cases: [],
};
