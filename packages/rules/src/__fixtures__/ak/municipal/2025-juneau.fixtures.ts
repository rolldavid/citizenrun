// Juneau's regular municipal election of 2025-10-07 (CBJ Charter § 6.1), as its clerk's
// timeline memo publishes it.
import type { RulesFixture } from '../../../types.ts';
import { JUNEAU_2025 } from './calendars.ts';
import { JUNEAU_DISTRICT_1 } from './offices.ts';

const CONTEST = { date: '2025-10-07', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'AK',
  source: JUNEAU_2025,
  contests: [
    {
      id: 'ak-2025-juneau-district-1',
      office: JUNEAU_DISTRICT_1,
      year: 2025,
      expect: [CONTEST],
      quote: 'Finalized Timelines for October 7, 2025, Regular Municipal Election',
    },
  ],
  cases: [],
};
