// Juneau's regular municipal election of 2026-10-06 (CBJ Charter § 6.1), as its clerk's
// elections page publishes it.
import type { RulesFixture } from '../../../types.ts';
import { JUNEAU_2026 } from './calendars.ts';
import { JUNEAU_DISTRICT_1 } from './offices.ts';

const CONTEST = { date: '2026-10-06', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'AK',
  source: JUNEAU_2026,
  contests: [
    {
      id: 'ak-2026-juneau-district-1',
      office: JUNEAU_DISTRICT_1,
      year: 2026,
      expect: [CONTEST],
      quote: 'October 6, 2026 Municipal Election',
    },
  ],
  cases: [],
};
