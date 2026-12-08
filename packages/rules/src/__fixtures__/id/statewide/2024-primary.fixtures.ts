// The May 21, 2024 primary as Twin Falls County's 2024 notice publishes the Secretary of State's
// filing period: March 4 (the twelfth Monday before the primary) to 5 p.m. on March 15 (the tenth
// Friday), 34-704 before Ch. 113, L. 2025. The Legislature was elected in 2024.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024 } from './calendars.ts';
import { LEGISLATORS } from './offices.ts';

const PRIMARY = { date: '2024-05-21', kind: 'primary', party: 'democratic' } as const;
const QUOTE = 'May 21, 2024 March 4 - 15, 2024 5:00 p.m.';

export const fixture: RulesFixture = {
  state: 'ID',
  source: CALENDAR_2024,
  contests: [],
  cases: LEGISLATORS.map(([name, office]) => ({
    id: `id-2024-primary-${name}-declaration`,
    office,
    contest: PRIMARY,
    expect: [
      {
        track: 'party_primary',
        opensOn: '2024-03-04',
        closesOn: '2024-03-15',
        closesTime: '17:00',
      },
    ],
    quote: QUOTE,
  })),
};
