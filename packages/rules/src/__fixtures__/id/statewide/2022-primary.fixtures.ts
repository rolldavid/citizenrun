// The May 17, 2022 primary as Twin Falls County's 2022 notice publishes the Secretary of State's
// filing deadline: 5 p.m. on Friday, March 11, the tenth Friday before the primary (34-704 before
// Ch. 113, L. 2025). The executive officers and the Legislature were elected in 2022.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022 } from './calendars.ts';
import { EXECUTIVES, LEGISLATORS } from './offices.ts';

const PRIMARY = { date: '2022-05-17', kind: 'primary', party: 'republican' } as const;
const QUOTE = 'May 17, 2022 March 11, 2022 5:00 p.m.';

export const fixture: RulesFixture = {
  state: 'ID',
  source: CALENDAR_2022,
  contests: [],
  cases: [...EXECUTIVES, ...LEGISLATORS].map(([name, office]) => ({
    id: `id-2022-primary-${name}-declaration`,
    office,
    contest: PRIMARY,
    expect: [{ track: 'party_primary', closesOn: '2022-03-11', closesTime: '17:00' }],
    quote: QUOTE,
  })),
};
