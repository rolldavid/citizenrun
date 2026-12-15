// Juneau's regular municipal election of 2024-10-01 (CBJ Charter § 6.1), as its clerk's 2024
// candidate page publishes it.
import type { RulesFixture } from '../../../types.ts';
import { JUNEAU_2024 } from './calendars.ts';
import { JUNEAU_DISTRICT_1 } from './offices.ts';

const CONTEST = { date: '2024-10-01', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'AK',
  source: JUNEAU_2024,
  contests: [
    {
      id: 'ak-2024-juneau-district-1',
      office: JUNEAU_DISTRICT_1,
      year: 2024,
      expect: [CONTEST],
      quote: 
        'Voters will elect the Mayor, one District 1 Assemblymember, one District 2 Assemblymember and three Board of Education members at the October 1, 2024 Regular Municipal Election.',
    },
  ],
  cases: [],
};
